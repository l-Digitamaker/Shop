/* نسخة تجريبية: كاش منفصل تمامًا عن البرنامج الأساسي (network-first) */
const C='pos-test-v2';
self.addEventListener('install',e=>{e.waitUntil(self.skipWaiting());});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys()
    .then(ks=>Promise.all(ks.filter(k=>k!==C&&k.indexOf('pos-test-')===0).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  if(e.request.url.indexOf('firestore.googleapis.com')>=0||e.request.url.indexOf('identitytoolkit')>=0)return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(C).then(x=>x.put(e.request,c)).catch(()=>{});return r;})
    .catch(()=>caches.match(e.request)));
});
