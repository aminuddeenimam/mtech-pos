// M-Tech POS service worker — keeps the app opening without internet.
// Bump VERSION on every release so phones pick up the new files.
const VERSION = 'mtech-pos-v2.19.0';
const SHELL = [
  './', './index.html', './manifest.json', './css/app.css',
  './js/app.js', './js/theme-boot.js', './js/sw-boot.js', './js/api.js', './js/vault.js', './js/db.js', './js/store.js', './js/util.js', './js/icons.js', './js/print.js', './js/chart.js', './js/native.js',
  './js/screens/dashboard.js', './js/screens/sell.js', './js/screens/sales.js', './js/screens/customers.js', './js/screens/products.js',
  './js/screens/purchasing.js', './js/screens/transfers.js', './js/screens/stocktake.js', './js/screens/till.js', './js/screens/reports.js', './js/screens/itemhistory.js',
  './js/screens/settings.js', './js/screens/ai.js', './js/screens/lookup.js', './js/screens/aftersale.js', './js/screens/faulty.js', './js/screens/requests.js', './js/screens/chat.js', './js/screens/zakat.js', './js/photos.js', './js/idcard.js', './vendor/qrcode.js', './js/pdf.js', './vendor/pdf-font.js', './vendor/jspdf.umd.min.js', './vendor/jspdf.plugin.autotable.min.js',
  './icons/crest.png', './icons/icon-192.png', './icons/icon-512.png', './icons/badge-96.png', './js/push.js',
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

// ---------- Phone notifications ----------
// The server sends { title, body, url, tag }. If the app is open on screen, the app shows it itself (no double alert).
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'M-Tech POS', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const onScreen = list.some((c) => c.visibilityState === 'visible' && c.focused);
    list.forEach((c) => c.postMessage({ type: 'mtech-push', data: d }));
    if (onScreen) return undefined;
    return self.registration.showNotification(d.title || 'M-Tech POS', {
      body: d.body || '', tag: d.tag || undefined, renotify: !!d.tag,
      icon: './icons/icon-192.png', badge: './icons/badge-96.png',
      data: { url: d.url || '#/dashboard' }, vibrate: [120, 60, 120],
    });
  }));
});

// Tapping the notification opens the app on the right screen (or brings the open app forward)
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = String((e.notification.data && e.notification.data.url) || '#/dashboard');
  const target = new URL('./' + (hash.startsWith('#') ? hash : '#/dashboard'), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const win = list.find((c) => c.url.startsWith(self.registration.scope));
    if (win) { win.postMessage({ type: 'mtech-open', hash }); return win.focus(); }
    return self.clients.openWindow(target);
  }));
});
