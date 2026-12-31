/* بالون دور — games catalog service worker.
   Network-first for every request inside its own scope (/Shop/games/); the cache is
   only an offline fallback. It exists because the Tally app's root worker (/Shop/sw.js)
   has scope /Shop/ and serves subresources cache-first, which kept handing repeat
   visitors an old app.js / games.json after the catalog was updated. A worker with the
   narrower scope takes over this subtree, so those requests never reach the root one. */

const CACHE = 'games-v4';
const SHELL = [
  './', './index.html', './styles.css', './app.js', './games.json',
  './categories.json', './manifest.json', './icon-192.png', './icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Best effort: a missing shell file must not block the install.
    await Promise.allSettled(SHELL.map(url => cache.add(new Request(url, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(k => k.indexOf('games-') === 0 && k !== CACHE).map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scopePath = new URL(self.registration.scope).pathname; // /Shop/games/
  if (url.pathname.indexOf(scopePath) !== 0) return;
  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    // no-store: never answer from the HTTP cache, so a visitor who is online always
    // gets the file that is live right now.
    const fresh = await fetch(req, { cache: 'no-store' });
    if (fresh && fresh.ok && fresh.type === 'basic') {
      // Await the write so the worker is still alive when it lands: a fire-and-forget
      // put can be dropped when the browser stops the worker right after responding.
      await cache.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const shell = await cache.match('./index.html', { ignoreSearch: true });
      if (shell) return shell;
    }
    return new Response('', { status: 504, statusText: 'offline' });
  }
}
