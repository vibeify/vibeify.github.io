/* VIBEIFY service worker: fast repeat loads, no stale app.
   - Hashed build assets (/assets/*): cache-first (immutable names).
   - App shell navigations (/ and /index.html): network-first, so a
     new deploy is seen immediately; cached shell offline.
   - Other same-origin pages (SEO landing pages): network-first,
     cached under their own URL, never as the app shell.
   - Same-origin static files (icons, manifest, favicon):
     stale-while-revalidate.
   - Never cached/intercepted: cross-origin API/audio, range
     requests, /vibeify.apk, /version.json, /og-cover.png (social
     card only), and sibling apps on this origin (/krishna-music/,
     /vibeify-app/) — their navigations must not overwrite the
     VIBEIFY shell cache.
   Cache is trimmed to a bounded size: hashed asset names change
   every deploy, so without trimming old builds accumulate forever.
   Bump CACHE when this file's strategy changes; activate deletes
   every older cache. Replaces the old third-party ad worker. */
const CACHE = 'vibeify-shell-v2'
const MAX_ENTRIES = 140
const SIBLING_APPS = ['/krishna-music/', '/vibeify-app/']

/** Pure request classification (unit-tested in tests/pwa.test.mjs). */
function classifyRequest(url, mode, method, hasRange, origin) {
  if (method !== 'GET') return 'bypass'
  if (hasRange) return 'bypass'
  if (url.origin !== origin) return 'bypass'
  const path = url.pathname
  if (SIBLING_APPS.some((p) => path.startsWith(p))) return 'bypass'
  if (path === '/vibeify.apk' || path === '/version.json') return 'bypass'
  if (path === '/og-cover.png') return 'bypass'
  if (path === '/' || path === '/index.html') return 'shell'
  if (mode === 'navigate' || path.endsWith('.html') || path.endsWith('/')) return 'page'
  if (path.startsWith('/assets/')) return 'asset'
  return 'static'
}
// Exposed for the node:test harness only; harmless in production.
self.__vibeifyClassify = classifyRequest
self.__vibeifyCacheName = CACHE

async function trimCache(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_ENTRIES) return
  // Cache keys come back in insertion order: drop the oldest, but
  // never the app shell.
  const excess = keys.length - MAX_ENTRIES
  let removed = 0
  for (const req of keys) {
    if (removed >= excess) break
    if (new URL(req.url).pathname === '/index.html') continue
    await cache.delete(req)
    removed += 1
  }
}

function putAndTrim(cache, key, res) {
  return cache
    .put(key, res)
    .then(() => trimCache(cache))
    .catch(() => {})
}

const OFFLINE_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>VIBEIFY — You are offline</title></head>' +
  '<body style="margin:0;background:#171817;color:#f2f0e9;' +
  'font-family:system-ui,sans-serif;display:grid;place-items:center;' +
  'min-height:100dvh;text-align:center;padding:24px">' +
  '<main><h1 style="font-size:28px;margin:0 0 8px">You are offline</h1>' +
  '<p style="color:#a8a49a;margin:0 0 20px">VIBEIFY needs a connection ' +
  'the first time it loads. Reconnect and try again.</p>' +
  '<button onclick="location.reload()" style="background:#3454a1;' +
  'color:#fff;border:0;border-radius:999px;padding:12px 28px;' +
  'font-size:15px;font-weight:700">Try again</button></main></body></html>'

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => caches.open(CACHE))
      .then((cache) => trimCache(cache))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  let url
  try {
    url = new URL(req.url)
  } catch {
    return
  }
  const kind = classifyRequest(
    url,
    req.mode,
    req.method,
    req.headers.has('range'),
    self.location.origin,
  )
  if (kind === 'bypass') return

  if (kind === 'shell' || kind === 'page') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches
              .open(CACHE)
              .then((c) => putAndTrim(c, kind === 'shell' ? '/index.html' : req, copy))
          }
          return res
        })
        .catch(async () => {
          const cache = await caches.open(CACHE)
          const hit =
            kind === 'shell'
              ? await cache.match('/index.html')
              : (await cache.match(req)) || (await cache.match('/index.html'))
          return (
            hit ||
            new Response(OFFLINE_HTML, {
              status: 503,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            })
          )
        }),
    )
    return
  }

  if (kind === 'asset') {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone()
              caches.open(CACHE).then((c) => putAndTrim(c, req, copy))
            }
            return res
          }),
      ),
    )
    return
  }

  // static: stale-while-revalidate
  event.respondWith(
    caches.match(req).then((hit) => {
      const refresh = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => putAndTrim(c, req, copy))
          }
          return res
        })
        .catch(() => hit)
      return hit || refresh
    }),
  )
})
