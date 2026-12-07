// service worker: offline use + automatic updates
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    var had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (had) window.dispatchEvent(new Event('mtech:update')); had = true; });
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      // look for a new version every 5 minutes, whenever the app is opened again, and when the internet comes back
      var check = function () { reg.update().catch(function () {}); };
      setInterval(check, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') check(); });
      window.addEventListener('online', check);
    }).catch(function () {});
  });
}
