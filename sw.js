/* Holy Quran app — service worker: caches the app shell (page, manifest,
   icons, emblem) so the installed app opens instantly and keeps working offline.
   Quran text is embedded in the page itself; tafsir and audio still load
   from the network when available (cross-origin requests pass through). */
var CACHE = 'holy-quran-v47';
var FONT_CACHE = 'holy-quran-fonts';
var DATA_CACHE = 'holy-quran-data';
var ASSETS = ['./', './index.html', './emblem.png', './manifest.webmanifest', './icon-192.png?v=40', './icon-512.png?v=40'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== FONT_CACHE && k !== DATA_CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  /* QCF page fonts never change: cache-first forever, so a visited page
     paints in Madani glyphs instantly, even offline. */
  if (url.hostname === 'verses.quran.foundation' && url.pathname.indexOf('/fonts/') !== -1) {
    e.respondWith(caches.open(FONT_CACHE).then(function (c) {
      return c.match(e.request).then(function (hit) {
        if (hit) return hit;
        return fetch(e.request).then(function (res) {
          if (res && (res.ok || res.type === 'opaque')) c.put(e.request, res.clone());
          return res;
        });
      });
    }));
    return;
  }
  /* Surah/page text never changes: cache-first forever, so repeat opens
     are instant and work offline. */
  if (url.hostname === 'api.alquran.cloud' &&
      (url.pathname.indexOf('/v1/surah/') !== -1 || url.pathname.indexOf('/v1/page/') !== -1)) {
    e.respondWith(caches.open(DATA_CACHE).then(function (c) {
      return c.match(e.request).then(function (hit) {
        if (hit) return hit;
        return fetch(e.request).then(function (res) {
          if (res && res.ok) c.put(e.request, res.clone());
          return res;
        });
      });
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;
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
