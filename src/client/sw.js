// Service worker: la app arranca aunque la red vaya lenta (modo PWA).
// La API y los WebSockets siempre van por red.
// NOTA: build.mjs reescribe CACHE con un hash del shell en cada build.
const CACHE = 'dubtv-v1';
const SHELL = ['/', '/tv', '/join', '/styles.css', '/assets/app.js', '/icon-512.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      // Borra TODAS las cachés de versiones anteriores. Sin esto,
      // caches.match() (que busca en todas las cachés) sigue sirviendo
      // el shell viejo para siempre tras cada deploy.
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/')) return; // siempre red
  if (e.request.method !== 'GET') return;
  e.respondWith(
    (async () => {
      // Solo se consulta la caché de ESTA versión (nunca las antiguas).
      const cache = await caches.open(CACHE);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      try {
        const resp = await fetch(e.request);
        if (resp.ok && resp.type === 'basic') {
          cache.put(e.request, resp.clone()).catch(() => {});
        }
        return resp;
      } catch (err) {
        // Solo la navegación vuelve al shell; los medios devuelven error
        // (nunca HTML en su lugar, o el <video> recibiría basura).
        if (e.request.mode === 'navigate') {
          const shell = (await cache.match('/tv')) || (await cache.match('/'));
          if (shell) return shell;
        }
        return Response.error();
      }
    })()
  );
});
