/* Holy Quran app — service worker.
   Light app shell installs first and runs immediately; resources then
   download gradually in the background into named caches that are NEVER
   deleted on update (fonts, data, audio, resources), so everything the
   user downloaded stays on the phone. Audio is excluded from the auto
   download: it is served cache-first only if the user downloaded that
   reciter; otherwise it streams from the network.

   v61 root fix (offline ERR_FAILED on /index.html): the v60 storage
   cleanup treated "./" and "./index.html" as duplicates (same
   normalized URL) and deleted index.html from every cache, so the
   offline navigation fallback found nothing and Chrome showed its
   error page. Now: cleanup never deletes shell assets, the shell is
   precached under BOTH keys, precache is per-asset resilient (one
   failed icon cannot kill the whole install), old shell caches are
   deleted only after the new shell is verified present, and every
   fetch handler always resolves to a real Response — never undefined.

   v69 root fix (counter 5430 of 2617, 207%): the page start guard was
   set only after an async cache scan, so every open trigger launched a
   parallel download queue sharing one counter. The page now locks
   synchronously and derives progress from a unique-resource set. Here:
   legacy/BF copies converge to ONE copy (copy, verify survivor, delete
   extras — never shell assets), the sync queue dedupes canonically and
   defers while the app page is visible (the page queue owns the
   download then, and manual pause/Data Saver are respected).

   v70 root fix (notification restart: "Download complete" then a new
   0%): the page registered Background Fetch in 400-item batches, so
   Chrome showed a complete notification per batch and the next batch
   restarted at 0%; a start during result-storing also re-fetched the
   just-finished batch. The page now registers ONE fetch for all
   genuinely missing resources and joins any existing registration.
   Here: no extra per-batch notification of our own (Chrome's single
   completion is the only one), the saved sync queue is pruned to
   genuinely-missing items after every fetch outcome (stale queues
   never re-download or re-notify), a notification cancel is recorded
   as a shared paused state the page respects on next open, and sync
   processing filters to missing items before fetching anything.

   v71: Mushaf bottom widget card compacted to 3 rows (no duplicated
   listen/surah labels, no clipped buttons at phone width), the page
   reserves the card height while widgets are shown so the last line
   is never covered, and a share button (page deep link, ayah text
   from the long-press menu) was added. Shell-only change.

   v72: page-jump placeholder shortened («الصفحة»/"Page") so it fits
   the narrow bottom-card field fully at 360px (was clipped «رقم الصفح»).
   Shell-only change. */
var CACHE = 'holy-quran-v72';
var FONT_CACHE = 'holy-quran-fonts';
var DATA_CACHE = 'holy-quran-data';
var AUDIO_CACHE = 'holy-quran-audio';
var RES_CACHE = 'holy-quran-resources';
var KEEP = [CACHE, FONT_CACHE, DATA_CACHE, AUDIO_CACHE, RES_CACHE];
var ASSETS = ['./index.html', './emblem.png', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
function shellUrls() {
  var base = (self.location && self.location.href) ||
             ((self.location && self.location.origin) + '/');
  return [new URL('./index.html', base).href,
          new URL('./', base).href];
}
function precache() {
  return caches.open(CACHE).then(function (c) {
    /* Per-asset: addAll is atomic — one failed asset used to abort the
       entire install, leaving no controlling SW and no offline shell. */
    return Promise.all(ASSETS.map(function (u) {
      return fetch(u, { cache: 'reload' }).then(function (res) {
        if (!res || !res.ok) return null;
        var abs = new URL(u, self.location.href).href;
        var puts = [c.put(abs, res.clone())];
        if (/\/index\.html$/.test(abs)) {
          /* Store the shell under the directory key too: start_url is
             ./index.html but users also land on ./ — both must work
             offline, and neither may ever be treated as a duplicate. */
          puts.push(c.put(shellUrls()[1], res.clone()));
        }
        return Promise.all(puts);
      }).catch(function () { return null; });
    }));
  });
}
self.addEventListener('install', function (e) {
  e.waitUntil(precache().then(function () { return self.skipWaiting(); }));
});
/* الصفحة تطلب تفعيل النسخة الجديدة فورًا عند فتح التطبيق (v55) */
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', function (e) {
  /* v59: NEVER whitelist-delete caches; resources/fonts/data/audio and
     unknown caches are preserved forever. v61: obsolete shell caches
     are removed ONLY after the current shell is verified cached —
     otherwise the old shell stays as the offline fallback. */
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.match(shellUrls()[0]).then(function (hit) {
      return hit || c.match(shellUrls()[1]);
    });
  }).then(function (shellHit) {
    if (!shellHit) return null; /* keep every old shell: offline first */
    return caches.keys().then(function (keys) {
      var olds = keys.filter(function (k) {
        return /^holy-quran-v\d+$/.test(k) && k !== CACHE;
      });
      /* v67: كاشات الشيل القديمة قد تحوي موارد محمّلة (خطوط/بيانات
         من نسخ سابقة) — حذفها قبل ترحيلها كان يعيد التنزيل من
         الصفر. تُرحَّل العناصر غير الشيل لكاشاتها الصحيحة أولًا،
         ولا يُحذف الكاش القديم إلا بعد نجاح الترحيل كله؛ أي عنصر
         معتم/فاشل يُبقي الكاش كما هو فلا يضيع مورد صالح. */
      return Promise.all(olds.map(function (k) {
        return caches.open(k).then(function (c) {
          return c.keys().then(function (reqs) {
            var keepCache = false;
            return Promise.all(reqs.map(function (r) {
              var p;
              try { p = new URL(r.url).pathname; } catch (e) { p = ""; }
              if (p.slice(-1) === "/" ||
                  /\/(index\.html|emblem\.png|manifest\.webmanifest|icon-\d+\.png)$/.test(p))
                return null; /* shell asset: superseded by current shell */
              return c.match(r.url).then(function (res) {
                if (!res || res.type === "opaque") { keepCache = true; return null; }
                return caches.open(cacheNameForUrl(r.url)).then(function (dst) {
                  return dst.match(r.url).then(function (have) {
                    if (have && have.type !== "opaque") return null;
                    return dst.put(r.url, res.clone ? res.clone() : res);
                  });
                });
              }).catch(function () { keepCache = true; });
            })).then(function () {
              if (!keepCache) return caches.delete(k);
              return null;
            });
          });
        }).catch(function () { return null; });
      }));
    });
  }).catch(function () { return null; })
    .then(function () { return self.clients.claim(); }));
});
function offlineResponse() {
  return new Response(
    '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">' +
    '<title>القرآن الكريم</title><body style="font-family:sans-serif;' +
    'text-align:center;padding:3em 1em"><h2>القرآن الكريم</h2>' +
    '<p>لا يوجد اتصال بالإنترنت الآن. افتح التطبيق مرة واحدة وأنت متصل ' +
    'ليعمل بعدها دون إنترنت دائمًا.</p></body></html>',
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
function cachedShell() {
  var urls = shellUrls();
  return caches.match(urls[0], { ignoreSearch: true }).then(function (hit) {
    return hit || caches.match(urls[1], { ignoreSearch: true });
  }).catch(function () { return null; });
}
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
          /* v69: نقل لا نسخ — النسخ دون حذف المصدر صنع نسخة ثانية
             دائمة. تُحذف النسخ الأخرى بعد التحقق من الباقية. */
          var copy = legacy.clone();
          var reqUrl = typeof request === 'string' ? request : request.url;
          c.put(request, copy).then(function () { return c.match(request); })
            .then(function (verified) {
              if (verified && verified.ok && verified.type !== 'opaque')
                return deleteCopiesElsewhere(reqUrl, cacheName);
            }).catch(function () {});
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
        }).catch(function () {
          if (hit) return hit; /* opaque copy still works offline */
          return fetch(request).catch(function () {
            return new Response('', { status: 504, statusText: 'Offline' });
          });
        });
      });
    });
  }).catch(function () {
    return new Response('', { status: 504, statusText: 'Offline' });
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
            if (legacy.type !== 'opaque') {
              var copy = legacy.clone();
              c.put(e.request.url, copy).then(function () { return c.match(e.request.url); })
                .then(function (verified) {
                  if (verified && verified.ok && verified.type !== 'opaque')
                    return deleteCopiesElsewhere(e.request.url, AUDIO_CACHE);
                }).catch(function () {});
            }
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
     the next open; cache fallback keeps it fully offline. v61: the
     network wait is bounded (weak signal must not hang the open on a
     blank page) and the fallback checks BOTH shell keys in ALL caches,
     finally a real offline page — never undefined/ERR_FAILED. */
  var isShellPage = e.request.mode === 'navigate' ||
    url.pathname === '/' || /\/index\.html$/.test(url.pathname) ||
    url.pathname.slice(-1) === '/';
  if (isShellPage) {
    var net = fetch(e.request).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone(), copy2 = res.clone();
        caches.open(CACHE).then(function (c) {
          return Promise.all([c.put(shellUrls()[0], copy),
                              c.put(shellUrls()[1], copy2)]);
        }).catch(function () {});
      }
      return res;
    });
    var timed = Promise.race([
      net,
      new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 3000); })
    ]);
    e.respondWith(timed.then(function (res) {
      if (res && res.ok) return res;
      if (res) return cachedShell().then(function (hit) { return hit || res; });
      return cachedShell().then(function (hit) {
        if (hit) return hit;
        return net.catch(function () { return offlineResponse(); });
      });
    }).catch(function () {
      return cachedShell().then(function (hit) { return hit || offlineResponse(); });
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
    }).catch(function () {
      return hit || new Response('', { status: 504, statusText: 'Offline' });
    });
    return hit || net;
  }).catch(function () {
    return new Response('', { status: 504, statusText: 'Offline' });
  }));
});

/* v66: Background Fetch + Background/Periodic Sync.
   Android freezes/kills the app page in the background, so the page
   download queue stops. Background Fetch is the legitimate system
   download (notification progress, continues with the app closed
   where Chrome supports it); its results are moved into the right
   resource caches here. Sync/periodic-sync process the queue the
   page saved, in bounded batches, whenever the system wakes us. */
function cacheNameForUrl(u) {
  try {
    var url = new URL(u);
    if ((url.hostname === 'verses.quran.foundation' && url.pathname.indexOf('/fonts/') !== -1) ||
        url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com')
      return FONT_CACHE;
    if (url.hostname === 'cdn.islamic.network') return AUDIO_CACHE;
    if (url.origin === self.location.origin) return RES_CACHE;
    return DATA_CACHE;
  } catch (e) { return DATA_CACHE; }
}
function isShellAssetUrlSW(u) {
  try {
    var url = new URL(u, self.location.href);
    if (url.origin !== self.location.origin) return false;
    return url.pathname.slice(-1) === '/' ||
      /\/(index\.html|emblem\.png|manifest\.webmanifest|icon-\d+\.png)$/.test(url.pathname);
  } catch (e) { return false; }
}
/* حذف نسخ الرابط نفسه من كل كاش عدا الباقي المعتمد — لا يُستدعى إلا
   بعد التحقق من نسخة باقية سليمة، ولا يمس أصول الشيل أبدًا. */
function deleteCopiesElsewhere(url, keepCache) {
  if (isShellAssetUrlSW(url)) return Promise.resolve();
  var key = normalizeCacheUrl(url);
  return caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) {
      return n !== keepCache && n !== 'holy-quran-meta';
    }).map(function (n) {
      return caches.open(n).then(function (c) {
        return c.keys().then(function (reqs) {
          return Promise.all(reqs.filter(function (r) {
            return normalizeCacheUrl(r.url) === key && !isShellAssetUrlSW(r.url);
          }).map(function (r) { return c.delete(r.url); }));
        });
      }).catch(function () {});
    }));
  }).catch(function () {});
}
function scanCacheCopies() {
  /* خريطة رابط قانوني -> [{cache,url}] عبر كل الكاشات (عدا الميتا) */
  return caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) { return n !== 'holy-quran-meta'; })
      .map(function (n) {
        return caches.open(n).then(function (c) { return c.keys(); })
          .then(function (reqs) {
            return reqs.map(function (r) { return { cache: n, url: r.url }; });
          }).catch(function () { return []; });
      }));
  }).then(function (lists) {
    var map = {};
    lists.forEach(function (l) {
      l.forEach(function (e) {
        var k = normalizeCacheUrl(e.url);
        (map[k] = map[k] || []).push(e);
      });
    });
    return map;
  }).catch(function () { return {}; });
}
function storeBackgroundFetch(event) {
  /* v69: نتائج الدفعة تتقارب لنسخة واحدة في الكاش الصحيح: إن وُجدت
     نسخة سليمة هناك لا تُكتب ثانية وتُحذف الزوائد؛ وإن وُجدت في كاش
     آخر تُكتب نسخة الدفعة في الصحيح ثم تُحذف القديمة بعد التحقق.
     سجلات مكررة داخل الدفعة نفسها تُفرَّد بالرابط القانوني. */
  return Promise.all([event.registration.matchAll(), scanCacheCopies()])
    .then(function (pair) {
      var records = pair[0], copies = pair[1], seen = {};
      return Promise.all(records.map(function (record) {
        var url = record.request.url;
        var key = normalizeCacheUrl(url);
        if (seen[key]) return null;
        seen[key] = 1;
        return record.responseReady.then(function (response) {
          if (!response || !response.ok || response.type === 'opaque') return null;
          var target = cacheNameForUrl(url);
          var existing = copies[key] || [];
          var inTarget = existing.filter(function (e) { return e.cache === target; })[0];
          var checkTarget = inTarget
            ? caches.open(target).then(function (c) { return c.match(inTarget.url); })
                .catch(function () { return null; })
            : Promise.resolve(null);
          return checkTarget.then(function (have) {
            if (have && have.ok && have.type !== 'opaque') {
              return deleteCopiesElsewhere(url, target);
            }
            return caches.open(target).then(function (c) {
              return c.put(url, response.clone ? response.clone() : response)
                .then(function () { return c.match(url); });
            }).then(function (verified) {
              if (verified && verified.ok && verified.type !== 'opaque')
                return deleteCopiesElsewhere(url, target);
              return null;
            });
          });
        }).catch(function () { return null; });
      }));
    });
}

/* حالة مشتركة مع الصفحة: إيقاف يدوي/اكتمال. إلغاء إشعار التنزيل
   والتطبيق مغلق يُسجَّل هنا إيقافًا فلا يبدأ تنزيل جديد عند الفتح
   التالي؛ والاكتمال يجعل أي إلغاء لاحق لتسجيل زائد بلا أثر. */
function downloadStateUrlSW() {
  return new URL('./download-state.json', self.location.href).href;
}
function readDownloadStateSW() {
  return caches.open('holy-quran-meta').then(function (meta) {
    return meta.match(downloadStateUrlSW());
  }).then(function (hit) {
    return hit ? hit.json().catch(function () { return {}; }) : {};
  }).catch(function () { return {}; });
}
function saveDownloadStateSW(patch) {
  return readDownloadStateSW().then(function (st) {
    var next = { paused: !!st.paused, complete: !!st.complete };
    if (patch && 'paused' in patch) next.paused = !!patch.paused;
    if (patch && 'complete' in patch) next.complete = !!patch.complete;
    return caches.open('holy-quran-meta').then(function (meta) {
      return meta.put(downloadStateUrlSW(), new Response(JSON.stringify(next),
        { headers: { 'Content-Type': 'application/json' } }));
    });
  }).catch(function () {});
}
function downloadQueueUrlSW() {
  return new URL('./download-queue.json', self.location.href).href;
}
function writeDownloadQueueSW(queue) {
  return caches.open('holy-quran-meta').then(function (meta) {
    return meta.put(downloadQueueUrlSW(), new Response(JSON.stringify(queue),
      { headers: { 'Content-Type': 'application/json' } }));
  }).catch(function () {});
}
/* تقليم قائمة المزامنة لما ينقص فعلًا فقط: قائمة قديمة بعناصر نزلت
   أصلًا كانت تُبقي المزامنة حية وتعيد فحص/جلب ما هو محفوظ. بعد أي
   نتيجة تنزيل نظامي لا يبقى في القائمة إلا الناقص الحقيقي، وإن لم
   ينقص شيء تُفرَّغ نهائيًا فلا نشاط ولا إشعار بعد الاكتمال. */
function pruneDownloadQueue() {
  return caches.open('holy-quran-meta').then(function (meta) {
    return meta.match(downloadQueueUrlSW()).then(function (hit) {
      if (!hit) return [];
      return hit.json().catch(function () { return []; });
    });
  }).then(function (queue) {
    if (!Array.isArray(queue) || !queue.length) return writeDownloadQueueSW([]);
    return scanCacheCopies().then(function (copies) {
      var seen = {}, remaining = [];
      queue.forEach(function (item) {
        if (!item || !item.url) return;
        var k = normalizeCacheUrl(item.url);
        if (seen[k] || copies[k]) return;
        seen[k] = 1; remaining.push(item);
      });
      return writeDownloadQueueSW(remaining).then(function () { return remaining; });
    });
  }).catch(function () { return []; });
}
self.addEventListener('backgroundfetchsuccess', function (e) {
  /* v70: لا إشعار إضافي منا لكل دفعة — إشعار كروم الواحد عند
     اكتمال التسجيل الوحيد هو الوحيد. بعد الحفظ تُقلَّم القائمة
     لما ينقص فعلًا (غالبًا لا شيء فتُفرَّغ نهائيًا). */
  e.waitUntil(storeBackgroundFetch(e).then(function () {
    return pruneDownloadQueue();
  }).catch(function () {}));
});
self.addEventListener('backgroundfetchfail', function (e) {
  /* Keep whatever arrived; queue pruned to genuinely missing only,
     so page/periodic sync resumes exactly the rest, nothing cached. */
  e.waitUntil(storeBackgroundFetch(e).then(function () {
    return pruneDownloadQueue();
  }).catch(function () {}));
});
self.addEventListener('backgroundfetchabort', function (e) {
  /* إلغاء من الإشعار = إيقاف يدوي: يُحفظ ما وصل، تُفرَّغ القائمة،
     ويُسجَّل الإيقاف مشتركًا فلا تستأنف المزامنة ولا الفتح التالي
     من وراء المستخدم. الاستثناء: إلغاء تسجيل زائد بعد اكتمال
     الموارد (حالة complete) فلا يصنع إيقافًا وهميًا. */
  e.waitUntil(storeBackgroundFetch(e).then(function () {
    return readDownloadStateSW();
  }).then(function (st) {
    if (st.complete) return writeDownloadQueueSW([]);
    return saveDownloadStateSW({ paused: true, complete: false })
      .then(function () { return writeDownloadQueueSW([]); });
  }).catch(function () {}));
});
function normalizeCacheUrl(u) {
  try {
    var url = new URL(u, self.location.href);
    var path = url.pathname;
    if (url.origin === self.location.origin) {
      if (path.slice(-1) === '/') path += 'index.html';
      if (/\/(index\.html|emblem\.png|manifest\.webmanifest|icon-\d+\.png)$/.test(path))
        return url.origin + path;
    }
    var params = [];
    url.searchParams.forEach(function (v, k) { params.push(k + '=' + v); });
    params.sort();
    return url.origin + decodeURIComponent(path) + (params.length ? '?' + params.join('&') : '');
  } catch (e) { return String(u); }
}
function processDownloadQueue(limit) {
  var queueUrl = new URL('./download-queue.json', self.location.href).href;
  /* v67: لا معالجة أثناء دفعة Background Fetch جارية — عناصرها لم
     تصل الكاش بعد فتبدو ناقصة ومعالجتها تعيد تنزيلها. */
  var bfActive = (self.registration && self.registration.backgroundFetch &&
                  self.registration.backgroundFetch.getIds)
    ? self.registration.backgroundFetch.getIds()
        .then(function (ids) { return ids.indexOf('holyquran-resources') !== -1; })
        .catch(function () { return false; })
    : Promise.resolve(false);
  return bfActive.then(function (active) {
    if (active) return null;
    /* v69: والتطبيق ظاهر، قائمة الصفحة هي صاحبة التنزيل (وتحترم
       الإيقاف اليدوي وموفّر البيانات) — معالجة المزامنة فوقها كانت
       تعيد جلب عناصر جارية. تُترك القائمة لما يُغلق التطبيق. */
    var visible = (self.clients && self.clients.matchAll)
      ? self.clients.matchAll({ type: 'window', includeUncontrolled: true })
          .then(function (cs) {
            return cs.some(function (c) { return c.visibilityState === 'visible'; });
          }).catch(function () { return false; })
      : Promise.resolve(false);
    return visible.then(function (isVisible) {
      if (isVisible) return null;
      return processDownloadQueueInner(limit, queueUrl);
    });
  });
}
function processDownloadQueueInner(limit, queueUrl) {
  return readDownloadStateSW().then(function (st) {
    if (st.paused) return writeDownloadQueueSW([]).then(function () { return null; });
    return processDownloadQueueInner2(limit, queueUrl);
  });
}
function processDownloadQueueInner2(limit, queueUrl) {
  return caches.open('holy-quran-meta').then(function (meta) {
    return meta.match(queueUrl).then(function (hit) {
      if (!hit) return null;
      return hit.json().then(function (queue) {
        if (!Array.isArray(queue) || !queue.length) return null;
        /* v69: تفريد القائمة بالرابط القانوني قبل أي معالجة */
        var seenQ = {};
        queue = queue.filter(function (item) {
          if (!item || !item.url) return false;
          var k = normalizeCacheUrl(item.url);
          if (seenQ[k]) return false;
          seenQ[k] = 1; return true;
        });
        if (!queue.length) return writeDownloadQueueSW([]).then(function () { return null; });
        /* v67: مسح كل الكاشات بروابط مطبّعة قبل أي جلب — عنصر محفوظ
           في كاش قديم أو بصيغة رابط مختلفة لا يُعاد تنزيله أبدًا،
           والقائمة القديمة (stale) لا تفرض إعادة ما نزل. */
        return caches.keys().then(function (names) {
          return Promise.all(names.filter(function (n) { return n !== 'holy-quran-meta'; })
            .map(function (n) {
              return caches.open(n).then(function (c) { return c.keys(); })
                .then(function (reqs) { return reqs.map(function (r) { return normalizeCacheUrl(r.url); }); })
                .catch(function () { return []; });
            }));
        }).then(function (lists) {
          var haveSet = {};
          lists.forEach(function (l) { l.forEach(function (k) { haveSet[k] = 1; }); });
          /* v70: الناقص فعلًا أولًا — قائمة قديمة كل عناصرها محفوظة
             تُفرَّغ فورًا بلا أي جلب، والدفعة من الناقص فقط. */
          var missingQ = queue.filter(function (item) {
            return !haveSet[normalizeCacheUrl(item.url)];
          });
          if (!missingQ.length)
            return writeDownloadQueueSW([]).then(function () { return null; });
          var batch = missingQ.slice(0, limit || 300);
          var rest = missingQ.slice(batch.length);
          var idx = 0, failed = [];
          function worker() {
            if (idx >= batch.length) return Promise.resolve();
            var item = batch[idx++];
            var itemKey = normalizeCacheUrl(item.url);
            if (haveSet[itemKey]) return worker();
            haveSet[itemKey] = 1; /* ادّعاء فوري: لا عاملان على عنصر واحد */
            return caches.match(item.url).then(function (have) {
              if (have) return null;
            return fetch(item.fetchUrl || item.url, { mode: 'cors' }).then(function (res) {
              if (!res || !res.ok || res.type === 'opaque') throw new Error('http');
              return caches.open(item.cache || cacheNameForUrl(item.url)).then(function (c) {
                return c.put(item.url, res);
              });
            });
            }).catch(function () { failed.push(item); }).then(worker);
          }
          return Promise.all([worker(), worker(), worker()]).then(function () {
            var remaining = failed.concat(rest);
            return meta.put(queueUrl, new Response(JSON.stringify(remaining),
              { headers: { 'Content-Type': 'application/json' } }));
          });
        });
      });
    });
  }).catch(function () { return null; });
}
self.addEventListener('sync', function (e) {
  if (e.tag === 'holyquran-resources') e.waitUntil(processDownloadQueue(300));
});
self.addEventListener('periodicsync', function (e) {
  if (e.tag === 'holyquran-resources') e.waitUntil(processDownloadQueue(300));
});
