// M-Tech POS Service Worker (v2 — sync-aware app shell)
const CACHE_NAME = 'mtech-pos-v3';
const ASSETS = [
  './index.html',
  './manifest.json',
  './src/localdb.js',
  './src/api.js',
  './src/sync.js',
  './src/logo.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Never intercept calls to the API server — those need real network handling,
  // not the app-shell cache, and must be allowed to fail naturally when offline.
  if (event.request.url.includes('mtech-pos-server.onrender.com')) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
