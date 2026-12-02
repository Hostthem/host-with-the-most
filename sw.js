// Service worker: lets the site open and work without internet.
const CACHE = 'hwtm-v3';
const CORE = ['./', 'index.html', 'style.css', 'app.js', 'logo.js', 'logo.png', 'manifest.json', 'icon.svg'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(new Request(u, {cache: 'reload'})).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url), nav = r.mode === 'navigate';
  if (r.method !== 'GET' || r.headers.has('range') || /[.]mp4$/i.test(u.pathname)) return;
  if (nav || u.origin === location.origin) {
    // Our own files: network first so updates show straight away; cache only when offline.
    e.respondWith((nav ? fetch(r) : fetch(r, {cache: 'no-cache'}))
      .then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(nav ? 'index.html' : r, copy)); } return res; })
      .catch(() => caches.match(nav ? 'index.html' : r).then(m => m || (nav ? caches.match('./') : Response.error()))));
    return;
  }
  // Fonts and other outside files: cache first.
  e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => { if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); } return res; })));
});
