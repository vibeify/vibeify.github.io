/* Cleanup service worker: removes the old third-party ad service
   worker from returning visitors' browsers, then unregisters
   itself. No caching, no push, no third-party code. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil(self.registration.unregister())
})
