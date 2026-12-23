/* VIBEIFY service worker — scope / on vibeify.github.io.
   Strategy:
   - Navigations: network-first, fall back to cached app shell (hash routing,
     so one document serves every route).
   - Same-origin assets (JS/CSS/icons): stale-while-revalidate.
   - Artwork (Saavn/Deezer CDNs): cache-first runtime cache, capped.
   - API/stream requests: network only, never cached (streams expire).
   Updates: skipWaiting + clients.claim, old caches purged on activate —
   no stale lock-in. Bump VERSION to force a clean shell. */
const VERSION = 'vibeify-v4'
const SHELL_CACHE = `${VERSION}-shell`
const RUNTIME_CACHE = `${VERSION}-runtime`
const ART_CACHE = `${VERSION}-artwork`
const ART_LIMIT = 160

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        // Individually, not addAll: one missing asset must not abort
        // the whole install and leave the app with no offline shell.
        Promise.allSettled(
          [
            './',
            './index.html',
            './manifest.webmanifest',
            './favicon.svg',
            './icons/icon-192.png',
            './icons/icon-512.png',
          ].map((url) => cache.add(url)),
        ),
      )
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => ![SHELL_CACHE, RUNTIME_CACHE, ART_CACHE].includes(k))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

async function trimCache(name, limit) {
  const cache = await caches.open(name)
  const keys = await cache.keys()
  if (keys.length > limit) {
    await Promise.all(keys.slice(0, keys.length - limit).map((k) => cache.delete(k)))
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  // Never intercept API or audio streams.
  if (
    url.hostname.endsWith('workers.dev') ||
    url.hostname.includes('saavncdn.com') && /\.(mp4|m4a|mp3)$/.test(url.pathname) ||
    url.hostname === 'lrclib.net' ||
    url.hostname === 'api.deezer.com'
  ) {
    return
  }

  // Navigations: fresh shell when online, cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(SHELL_CACHE).then((c) => c.put('./index.html', copy))
          }
          return res
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE)
          return (
            (await cache.match('./index.html')) ||
            (await cache.match('./')) ||
            new Response('VIBEIFY is offline. Reconnect and try again.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          )
        }),
    )
    return
  }

  // Artwork images: cache-first.
  if (
    request.destination === 'image' &&
    (url.hostname.includes('saavncdn.com') || url.hostname.includes('dzcdn.net'))
  ) {
    event.respondWith(
      caches.open(ART_CACHE).then(async (cache) => {
        const hit = await cache.match(request)
        if (hit) return hit
        try {
          const res = await fetch(request)
          // Cross-origin <img> loads are opaque (status 0, ok=false);
          // without this the artwork cache would never store anything.
          if (res.ok || res.type === 'opaque') {
            cache.put(request, res.clone())
            trimCache(ART_CACHE, ART_LIMIT)
          }
          return res
        } catch {
          return new Response('', { status: 504 })
        }
      }),
    )
    return
  }

  // Web fonts: cache-first so the offline shell keeps its typography.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const hit = await cache.match(request)
        if (hit) return hit
        const res = await fetch(request)
        if (res.ok || res.type === 'opaque') cache.put(request, res.clone())
        return res
      }),
    )
    return
  }

  // Same-origin static assets: stale-while-revalidate.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const hit = await cache.match(request)
        const network = fetch(request)
          .then((res) => {
            // Only full 200s — cache.put rejects 206 range responses.
            if (res.status === 200) cache.put(request, res.clone())
            return res
          })
          .catch(() => hit || new Response('', { status: 504 }))
        return hit || network
      }),
    )
  }
})
