/* المصحف — service worker.
   - الصفحة نفسها (النص والخط والأرباع جوّاها) بتتخزّن أول مرة وبتفتح بعد كده من غير نت.
   - التلاوة: ملفات mp3 بتتبث مباشرة من غير اعتراض (الاعتراض كسر التشغيل على آيفون)،
     والمشغّل نفسه بيحفظ الآية اللي بتتسمع في كاش الصوت وبيقرأ منه قبل البث. */
const VERSION = 'v6-fe24bab542';
const SHELL_CACHE = 'mushaf-shell-' + VERSION;
const AUDIO_CACHE = 'mushaf-audio';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(SHELL_CACHE)
        .then((cache) => Promise.all(SHELL.map((u) => cache.add(new Request(u, { cache: 'reload' })))))
        .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k.indexOf('mushaf-shell-') === 0 && k !== SHELL_CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

function slice(buffer, rangeHeader) {
    const total = buffer.byteLength;
    const m = /bytes=(\d*)-(\d*)/.exec(rangeHeader || '');
    if (!m) return new Response(buffer, { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(total), 'Accept-Ranges': 'bytes' } });
    let start = m[1] === '' ? Math.max(0, total - Number(m[2])) : Number(m[1]);
    let end = m[1] === '' || m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1);
    if (start >= total) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
    const part = buffer.slice(start, end + 1);
    return new Response(part, { status: 206, headers: {
        'Content-Type': 'audio/mpeg', 'Content-Length': String(part.byteLength),
        'Content-Range': 'bytes ' + start + '-' + end + '/' + total, 'Accept-Ranges': 'bytes' } });
}

async function audio(request, event) {
    const cache = await caches.open(AUDIO_CACHE);
    const range = request.headers.get('range');
    let hit = await cache.match(request.url);
    if (hit) {
        if (hit.type === 'opaque' || hit.status === 0) return hit;
        return slice(await hit.arrayBuffer(), range);
    }
    const url = new URL(request.url);
    /* Long recordings (full-surah masters, selected recitations) stream straight
       from the host. Buffering a 50 MB file before the first sound made them look
       broken, especially on iPhone. */
    if (url.pathname.indexOf('/audio-surah/') >= 0 || /(^|\.)archive\.org$/.test(url.hostname)) {
        return fetch(request);
    }
    try {
        const res = await fetch(request.url, { mode: 'cors' });
        if (res.ok && res.status === 200) {
            const copy = res.clone();
            const storing = cache.put(request.url, copy).catch(() => {});
            if (event && event.waitUntil) event.waitUntil(storing);
            return res;
        }
    } catch (error) { /* host without CORS: pass through below */ }
    return fetch(request);
}

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    /* Only ayah-sized files go through the cache (so they can play offline).
       Full-surah and selected recitations are tens of MB: intercepting them here
       would download the whole file before playback could start, so let the
       browser stream those natively with range requests instead. */
    /* Audio streams natively: intercepting it here broke playback on iPhone
       (opaque/range responses the media element refuses). */
    if (/\.mp3$/i.test(url.pathname)) return;
    /* Printed mushaf page images: cache-first so opened pages read offline. */
    if (url.hostname === 'files.quran.app') {
        event.respondWith(caches.open('mushaf-pages').then(async (cache) => {
            const hit = await cache.match(request.url);
            if (hit) return hit;
            const res = await fetch(request);
            if (res && (res.ok || res.type === 'opaque')) {
                const copy = res.clone();
                event.waitUntil(cache.put(request.url, copy).catch(() => {}));
            }
            return res;
        }));
        return;
    }
    if (url.origin !== self.location.origin) return;
    if (request.mode === 'navigate') {
        /* الصفحة نفسها: نجيب آخر نسخة من النت الأول (عشان التحديثات توصل فورًا)، ولو مفيش نت نفتح المخزّنة. */
        event.respondWith(
            fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }).then((res) => {
                if (res && res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put('index.html', copy)); }
                return res;
            }).catch(() => caches.match('index.html'))
        );
        return;
    }
    event.respondWith(
        caches.match(request, { ignoreSearch: true }).then((hit) => {
            if (hit) return hit;
            return fetch(request).catch(() => (request.mode === 'navigate' ? caches.match('index.html') : Response.error()));
        })
    );
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const hash = (event.notification.data && event.notification.data.hash) || '#/';
    const url = self.registration.scope + hash.replace(/^#/, '#');
    event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
        for (const client of list) {
            if (client.url.indexOf(self.registration.scope) === 0 && 'focus' in client) {
                client.navigate(url).catch(() => {});
                return client.focus();
            }
        }
        return clients.openWindow(url);
    }));
});
