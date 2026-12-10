// Minimal offline support. Same-origin GETs only; FX/other cross-origin calls are never intercepted.
const CACHE = 'portfolio-app-v1';
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './manifest.webmanifest', './icon.svg'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const isFeed = url.pathname.endsWith('/prices.json');
  if (isFeed || req.mode === 'navigate') {
    // network first, fall back to cache (so prices/app open offline)
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return r; })
      .catch(() => caches.match(req).then(m => m || caches.match('./'))));
    return;
  }
  // static assets: cache first, update in background
  e.respondWith(caches.match(req).then(m => {
    const net = fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return r; }).catch(() => m);
    return m || net;
  }));
});
