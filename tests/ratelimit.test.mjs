import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getStreamUrl, clearCatalogCache, searchTracks, searchRich, searchArtist, englishHits } from '../src/services/api/saavn.ts'
import { httpJson } from '../src/services/api/http.ts'

/** Quota protection: cache + dedupe + negative cache + prefetch budget
 *  keep Krishna's free 100k/day API quota from being wasted. */

const b64url = (s) => Buffer.from(s, 'utf8').toString('base64url')
const extId = (title, artist) => `ext1.${b64url(title)}.${b64url(artist)}`

let calls = []
function mockFetch(handler) {
  calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    const body = handler(String(url))
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => body,
    }
  }
}
const count = (part) => calls.filter((u) => u.includes(part)).length

test('stream: concurrent + repeat calls share one network request, force refetches', async () => {
  clearCatalogCache()
  mockFetch(() => ({ url: 'https://aac.saavncdn.com/x_320.mp4', quality: '320kbps' }))
  const [a, b] = await Promise.all([getStreamUrl('songA'), getStreamUrl('songA')])
  assert.equal(a, b)
  assert.equal(count('/api/stream'), 1)
  await getStreamUrl('songA') // 30-min stream cache
  assert.equal(count('/api/stream'), 1)
  await getStreamUrl('songA', true) // audio-error path: fresh URL
  assert.equal(count('/api/stream'), 2)
})

test('external resolve: prefetch + play share one search + stream', async () => {
  clearCatalogCache()
  mockFetch((url) =>
    url.includes('/api/search')
      ? { tracks: [{ id: 's1', title: 'Kesariya', artist: 'Arijit Singh', duration: 268 }] }
      : { url: 'https://aac.saavncdn.com/k_320.mp4', quality: '320kbps' },
  )
  const id = extId('Kesariya', 'Arijit Singh')
  const [a, b] = await Promise.all([getStreamUrl(id), getStreamUrl(id)])
  assert.equal(a, b)
  assert.equal(count('/api/search'), 1)
  assert.equal(count('/api/stream'), 1)
  await getStreamUrl(id) // resolved id + stream caches
  assert.equal(count('/api/search'), 1)
  assert.equal(count('/api/stream'), 1)
})

test('negative cache: empty search is not retried for 60s', async () => {
  clearCatalogCache()
  mockFetch(() => ({ tracks: [] }))
  const id = extId('No Such Song Zzz', 'Nobody')
  await assert.rejects(getStreamUrl(id, false, undefined, 1))
  const afterFirst = count('/api/search')
  assert.ok(afterFirst > 0)
  await assert.rejects(getStreamUrl(id, false, undefined, 1))
  assert.equal(count('/api/search'), afterFirst) // served from negative cache
})

test('play-only rule: prefetch makes zero API calls, playback resolves', async () => {
  clearCatalogCache()
  mockFetch(() => ({ url: 'https://aac.saavncdn.com/p_320.mp4', quality: '320kbps' }))
  for (let i = 0; i < 25; i++) {
    await assert.rejects(getStreamUrl(`prefetch${i}`, false, undefined, 1, 6000, true, 'prefetch'))
  }
  assert.equal(count('workers.dev'), 0) // hover/warm-up never spends quota
  // A real play still goes through immediately: exactly one stream call.
  const url = await getStreamUrl('realPlay1', false, undefined, 1, 6000, true, 'playback')
  assert.ok(url.includes('_320.mp4'))
  assert.equal(count('/api/stream'), 1)
  // Prefetch after play is cache-only and free.
  assert.ok((await getStreamUrl('realPlay1', false, undefined, 1, 6000, true, 'prefetch')).includes('_320.mp4'))
  assert.equal(count('/api/stream'), 1)
})

test('play-only rule: search/browse/discovery make zero own-API calls', async () => {
  clearCatalogCache()
  // Free catalog services answer empty; the point is which hosts fire.
  mockFetch(() => ({}))
  await searchTracks('kesariya browse test')
  await searchRich('arijit browse test', 1)
  await searchArtist('Arijit Browse Test', 0)
  await englishHits()
  assert.equal(count('vibeify-backup-api'), 0)
  assert.ok(calls.length > 0) // free services were used instead
})

test('cache-first SWR: stale served instantly, refreshed in background', async () => {
  let version = 1
  mockFetch(() => ({ v: version }))
  const url = 'https://vibeify-backup-api.rishabh951932.workers.dev/api/search?q=swr-test'
  const opts = { cacheTtlMs: 30, staleTtlMs: 60000, swr: true, retries: 0 }
  assert.equal((await httpJson(url, opts)).v, 1)
  assert.equal(count('/api/search'), 1)
  await httpJson(url, opts) // fresh cache: zero network
  assert.equal(count('/api/search'), 1)
  version = 2
  await new Promise((r) => setTimeout(r, 50)) // entry now stale
  assert.equal((await httpJson(url, opts)).v, 1) // stale answer, no wait
  await new Promise((r) => setTimeout(r, 100)) // background refresh lands
  assert.equal((await httpJson(url, opts)).v, 2)
})

test('resolved id mapping persists (hashed) for zero-search replays', async () => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  }
  clearCatalogCache()
  mockFetch((url) =>
    url.includes('/api/search')
      ? { tracks: [{ id: 's9', title: 'Tum Hi Ho', artist: 'Arijit Singh', duration: 262 }] }
      : { url: 'https://aac.saavncdn.com/t_320.mp4', quality: '320kbps' },
  )
  await getStreamUrl(extId('Tum Hi Ho', 'Arijit Singh'))
  await new Promise((r) => setTimeout(r, 1200)) // debounced save
  const saved = store.get('vibeify-resolved-v2')
  assert.ok(saved && saved.includes('s9'))
  assert.ok(!saved.includes('Tum')) // hashed keys, no plain titles
  clearCatalogCache()
  assert.equal(store.get('vibeify-resolved-v2'), undefined)
})
