/* Holy Quran app — service worker: caches the app shell (page, manifest,
   icons, emblem) so the installed app opens instantly and keeps working offline.
   Quran text is embedded in the page itself; tafsir and audio still load
   from the network when available (cross-origin requests pass through). */
var CACHE = 'holy-quran-v10';
var ASSETS = ['./', './index.html', './emblem.png', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(function (hit) {
    var net = fetch(e.request).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request.url.split('?')[0], copy); });
      }
      return res;
    }).catch(function () { return hit; });
    return hit || net;
  }));
});
