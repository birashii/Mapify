const CACHE_NAME = 'mapify-v12';
const TILE_CACHE = 'mapify-tiles-v1';
const APP_SHELL = ['./', './index.html', './styles.css?v=12', './app.js?v=12', './manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(APP_SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (e) => {
  const url = e.request.url;

  // Cache-first for map tiles to save mobile data on daily commutes
  if (url.includes('tile.openstreetmap.org') || url.includes('tile.opentopomap.org')) {
    e.respondWith(
      caches.open(TILE_CACHE).then((cache) =>
        cache.match(e.request).then((cached) => {
          if (cached) return cached;
          return fetch(e.request).then((res) => {
            if (res.ok) cache.put(e.request, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  // Network-first for app files
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
