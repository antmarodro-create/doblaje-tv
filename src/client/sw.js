// Service worker: la app arranca aunque la red vaya lenta (modo PWA).
// La API y los WebSockets siempre van por red.
const CACHE = 'dubtv-v1';
const SHELL = ['/', '/styles.css', '/assets/app.js', '/icon-512.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/')) return; // siempre red
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request)
          .then((resp) => {
            if (resp.ok) {
              const cl = resp.clone();
              caches.open(CACHE).then((c) => c.put(e.request, cl).catch(() => {}));
            }
            return resp;
          })
          .catch(() => caches.match('/'))
    )
  );
});
