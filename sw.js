/* Holy Quran app — service worker.
   Light app shell installs first and runs immediately; resources then
   download gradually in the background into named caches that are NEVER
   deleted on update (fonts, data, audio, resources), so everything the
   user downloaded stays on the phone. Audio is excluded from the auto
   download: it is served cache-first only if the user downloaded that
   reciter; otherwise it streams from the network. */
var CACHE = 'holy-quran-v60';
var FONT_CACHE = 'holy-quran-fonts';
var DATA_CACHE = 'holy-quran-data';
var AUDIO_CACHE = 'holy-quran-audio';
var RES_CACHE = 'holy-quran-resources';
var KEEP = [CACHE, FONT_CACHE, DATA_CACHE, AUDIO_CACHE, RES_CACHE];
var ASSETS = ['./', './index.html', './emblem.png', './manifest.webmanifest', './icon-192.png?v=40', './icon-512.png?v=40'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
/* الصفحة تطلب تفعيل النسخة الجديدة فورًا عند فتح التطبيق (v55) */
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', function (e) {
  /* v59 root fix: NEVER whitelist-delete caches. Only obsolete shell
     caches (holy-quran-vNN, not current) are removed; resources, fonts,
     data, audio and any legacy/unknown cache are preserved forever, so
     an update can never wipe downloaded offline resources. */
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return /^holy-quran-v\d+$/.test(k) && k !== CACHE;
    }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
function cacheFirst(cacheName, request, store) {
  return caches.open(cacheName).then(function (c) {
    return c.match(request).then(function (hit) {
      if (hit && hit.type !== 'opaque') return hit;
      /* v60: opaque responses carry megabytes of quota padding each in
         Chrome — never store one, never copy one between caches. An
         opaque hit is replaced by a CORS copy when online and kept
         only as an offline fallback. */
      return caches.match(request, { ignoreSearch: false }).then(function (legacy) {
        if (legacy && legacy.type !== 'opaque') {
          var copy = legacy.clone();
          c.put(request, copy).catch(function () {});
          return legacy;
        }
        return null;
      }).then(function (legacy) {
        if (legacy) return legacy;
        var url = typeof request === 'string' ? request : request.url;
        return fetch(url, { mode: 'cors' }).then(function (res) {
          if (store && res && res.ok && res.type !== 'opaque') {
            var copy = res.clone();
            c.put(request, copy).catch(function () {});
          }
          return res;
        }).catch(function (err) {
          if (hit) return hit; /* opaque copy still works offline */
          return fetch(request);
        });
      });
    });
  });
}
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if ((url.hostname === 'verses.quran.foundation' && url.pathname.indexOf('/fonts/') !== -1) ||
      url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(cacheFirst(FONT_CACHE, e.request, true));
    return;
  }
  if (url.hostname === 'api.alquran.cloud' || url.hostname === 'api.quran.com') {
    e.respondWith(cacheFirst(DATA_CACHE, e.request, true));
    return;
  }
  /* Audio: downloaded reciter from cache (full file answers range too);
     otherwise stream — never auto-cache audio. */
  if (url.hostname === 'cdn.islamic.network') {
    e.respondWith(caches.open(AUDIO_CACHE).then(function (c) {
      return c.match(e.request.url).then(function (hit) {
        if (hit) return hit;
        return caches.match(e.request.url).then(function (legacy) {
          /* Never copy an opaque audio entry into another cache: that
             duplicates its quota padding. Serve it where it lives. */
          if (legacy) {
            if (legacy.type !== 'opaque') { var copy = legacy.clone(); c.put(e.request.url, copy).catch(function () {}); }
            return legacy;
          }
          return fetch(e.request);
        });
      });
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;
  /* Network-first for the app shell page so updates reach the phone on
     the next open instead of lagging a version behind; cache fallback
     keeps it fully offline. Resource caches are untouched. */
  var isShellPage = e.request.mode === 'navigate' ||
    url.pathname === '/' || /\/index\.html$/.test(url.pathname) ||
    url.pathname.slice(-1) === '/';
  if (isShellPage) {
    e.respondWith(fetch(e.request).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) {
          c.put(new URL('./index.html', self.location.href).href, copy);
        }).catch(function () {});
      }
      return res;
    }).catch(function () {
      return caches.match(new URL('./index.html', self.location.href).href, { ignoreSearch: true })
        .then(function (hit) { return hit || caches.match(e.request, { ignoreSearch: true }); });
    }));
    return;
  }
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
