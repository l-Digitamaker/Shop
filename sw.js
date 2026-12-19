const C = 'shop-shell-v121-receipt-snapshot-full';
const ASSETS = ['./', './index.html', './manifest.json', './fb.js', './fb-config.js', './sync.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png', './icons/apple-touch-icon.png', './icons/favicon-32.png'];

/* التثبيت: بنجيب كل الملفات من الشبكة (cache:'reload') عشان نتخطى كاش المتصفح */
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(C).then((c) => Promise.all(ASSETS.map((u) => {
      const req = new Request(u, { cache: 'reload' });
      return fetch(req).then((r) => { if (r && r.ok) return c.put(u, r); }).catch(() => {});
    }))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== C).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isDocRequest(req, url) {
  return req.mode === 'navigate' || url.indexOf('/index.html') >= 0 || /\/Shop\/$/.test(url);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = e.request.url;
  if (url.indexOf('firestore.googleapis.com') >= 0 || url.indexOf('/identitytoolkit/') >= 0) return;

  /* صفحة البرنامج: الشبكة الأول، والكاش احتياطي لو مفيش نت */
  if (isDocRequest(e.request, url)) {
    e.respondWith(
      fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(C).then((c) => c.put(e.request, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  /* باقي الملفات: الكاش الأول */
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(C).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
