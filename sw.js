// Keeps the app opening instantly and even offline. Data itself is cached by Firestore.
const CACHE = 'taal-shell-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter(key => key.startsWith('taal-shell-') && key !== CACHE)
        .map(key => caches.delete(key))
    );

    await clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  if (
    event.request.method !== 'GET' ||
    (url.origin !== location.origin &&
     url.hostname !== 'www.gstatic.com')
  ) return;

  event.respondWith(
    caches.open(CACHE).then(async cache => {
      const cached = await cache.match(event.request);

      const network = fetch(event.request).then(response => {
        if (response.ok || response.type === 'opaque') {
          cache.put(event.request, response.clone());
        }
        return response;
      }).catch(() => cached);

      return cached || network;
    })
  );
});
