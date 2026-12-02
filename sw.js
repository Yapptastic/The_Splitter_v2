// The Splitter Service Worker (v15 - offline intro video + app shell)
const APP_CACHE = 'splitter-app-v15';
const OCR_CACHE = 'splitter-ocr-assets-v1';
const SHARED_CACHE = 'shared-media';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './intro.mp4'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => Promise.allSettled(APP_SHELL.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => ![APP_CACHE, OCR_CACHE, SHARED_CACHE].includes(k))
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 1. Intercept Android Web Share Target POST with screenshot
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-timecard')) {
    event.respondWith((async () => {
      try {
        const formData = await event.request.formData();
        const file = formData.get('timecard_image');
        if (file) {
          const cache = await caches.open(SHARED_CACHE);
          const headers = new Headers({
            'Content-Type': file.type || 'image/png',
            'X-Shared-Filename': file.name || 'shared-timecard.png',
            'X-Shared-Timestamp': String(Date.now())
          });
          await cache.put('/latest-timecard', new Response(file, { headers }));
        }
      } catch (err) {
        // Still redirect into the app cleanly
      }
      return Response.redirect('./index.html?shared=1', 303);
    })());
    return;
  }

  if (event.request.method !== 'GET') return;

  // 2. Cache-first for Tesseract.js CDN scripts, WASM core, and English traineddata
  const isOcrAsset =
    url.hostname.includes('jsdelivr.net') ||
    url.hostname.includes('unpkg.com') ||
    url.pathname.includes('tesseract') ||
    url.pathname.endsWith('.wasm') ||
    url.pathname.endsWith('.traineddata.gz');

  if (isOcrAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(OCR_CACHE);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      try {
        const fresh = await fetch(event.request);
        if (fresh && (fresh.ok || fresh.type === 'opaque')) {
          cache.put(event.request, fresh.clone());
        }
        return fresh;
      } catch (err) {
        return cached || Response.error();
      }
    })());
    return;
  }

  // 3. Network-first with cache fallback for same-origin app assets
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(APP_CACHE);
      try {
        const fresh = await fetch(event.request);
        if (fresh && fresh.ok) {
          cache.put(event.request, fresh.clone());
        }
        return fresh;
      } catch (err) {
        const cached = await cache.match(event.request, { ignoreSearch: true });
        return cached || cache.match('./index.html');
      }
    })());
  }
});
