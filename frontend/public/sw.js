self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  // Pass-through fetch handler so API/WS stay live and fresh; enables PWA installability.
  if (event.request.method !== 'GET') return
  event.respondWith(fetch(event.request))
})
