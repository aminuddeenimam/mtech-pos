// M-Tech POS service worker — keeps the app opening without internet.
// Bump VERSION on every release so phones pick up the new files.
const VERSION = 'mtech-pos-v2.17.1';
const SHELL = [
  './', './index.html', './manifest.json', './css/app.css',
  './js/app.js', './js/theme-boot.js', './js/sw-boot.js', './js/api.js', './js/vault.js', './js/db.js', './js/store.js', './js/util.js', './js/icons.js', './js/print.js', './js/chart.js', './js/native.js',
  './js/screens/dashboard.js', './js/screens/sell.js', './js/screens/sales.js', './js/screens/customers.js', './js/screens/products.js',
  './js/screens/purchasing.js', './js/screens/transfers.js', './js/screens/stocktake.js', './js/screens/till.js', './js/screens/reports.js',
  './js/screens/settings.js', './js/screens/ai.js', './js/screens/lookup.js', './js/screens/aftersale.js', './js/screens/faulty.js', './js/screens/requests.js', './js/screens/chat.js', './js/screens/zakat.js', './js/photos.js', './js/idcard.js', './vendor/qrcode.js', './js/pdf.js', './vendor/pdf-font.js', './vendor/jspdf.umd.min.js', './vendor/jspdf.plugin.autotable.min.js',
  './icons/crest.png', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const fontish = url.hostname.includes('fonts.g');
  // only the app's own files (and fonts) are cached — never the server's answers, whatever its address
  if (e.request.method !== 'GET' || (url.origin !== location.origin && !fontish) || url.pathname.includes('/api/')) return;
  // App files: network first (fresh after a release), fall back to cache offline. Fonts: cache first.
  e.respondWith(
    fontish
      ? caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return res; }))
      : fetch(e.request).then((res) => {
        if (res.ok && url.origin === location.origin) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('./index.html')))
  );
});
