const CACHE_NAME = 'the-splitter-v1';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
    self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-timecard')) {
    event.respondWith((async () => {
      const formData = await event.request.formData();
      const file = formData.get('timecard_image');
      if (file) {
        const cache = await caches.open('shared-media');
        await cache.put('/latest-timecard', new Response(file));
      }
      return Response.redirect('./?shared=1', 303);
    })());
  }
});

  );
});
