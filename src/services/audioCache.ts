/**
 * Played-audio cache — Krishna's rule (2026-12-27): the Cloudflare API
 * is called ONLY when a song plays or downloads, and a download should
 * come from cache whenever possible (zero API calls).
 *
 * When a song plays, its audio is stored here in the background
 * (bounded LRU), so a later Download / Save-offline / replay of that
 * song needs no Cloudflare request at all. Explicit offline saves live
 * in their own cache (offline.ts); this module reads both.
 */
export const PLAY_CACHE_NAME = 'vibeify-playcache-v1'
export const OFFLINE_CACHE_NAME = 'vibeify-offline-v1'
export const PLAY_CACHE_MAX_SONGS = 20
export const PLAY_CACHE_MAX_BYTES = 150 * 1024 * 1024

const INDEX_KEY = 'vibeify-playcache-index-v1'
const audioKey = (id: string) => `/__offline__/audio/${encodeURIComponent(id)}`
const playKey = (id: string) => `/__playcache__/audio/${encodeURIComponent(id)}`

interface PlayCacheEntry {
  size: number
  at: number
  kbps: number
}

const supported = () => typeof window !== 'undefined' && 'caches' in window

function loadIndex(): Record<string, PlayCacheEntry> {
  try {
    const raw = localStorage.getItem(INDEX_KEY)
    if (!raw || raw.length > 64 * 1024) return {}
    const obj = JSON.parse(raw) as Record<string, PlayCacheEntry>
    const out: Record<string, PlayCacheEntry> = {}
    for (const [id, e] of Object.entries(obj)) {
      if (e && Number.isFinite(e.size) && e.size > 0 && Number.isFinite(e.at)) {
        out[id] = { size: e.size, at: e.at, kbps: Number(e.kbps) || 0 }
      }
    }
    return out
  } catch {
    return {}
  }
}

function saveIndex(index: Record<string, PlayCacheEntry>): void {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index))
  } catch { /* quota — cache still works, LRU just forgets */ }
}

export const kbpsOfUrl = (url: string): number => {
  const m = /_(\d+)\.(?:mp4|m4a)(?:[?#]|$)/i.exec(url)
  return m ? Number(m[1]) : 0
}

export interface CachedAudio {
  blob: Blob
  /** 0 = unknown (explicit offline save). */
  kbps: number
  source: 'offline' | 'playcache'
}

/** Audio already on this device (offline save first, then play cache). */
export async function getCachedAudio(id: string): Promise<CachedAudio | null> {
  if (!supported() || !id) return null
  try {
    const offline = await caches.open(OFFLINE_CACHE_NAME)
    const saved = await offline.match(audioKey(id))
    if (saved) {
      const blob = await saved.blob()
      if (blob.size) return { blob, kbps: 0, source: 'offline' }
    }
    const play = await caches.open(PLAY_CACHE_NAME)
    const hit = await play.match(playKey(id))
    if (hit) {
      const blob = await hit.blob()
      if (blob.size) {
        const index = loadIndex()
        const entry = index[id]
        if (entry) {
          entry.at = Date.now() // LRU touch
          saveIndex(index)
        }
        return { blob, kbps: entry?.kbps || 0, source: 'playcache' }
      }
    }
  } catch { /* cache unavailable — caller resolves normally */ }
  return null
}

/** Store a complete audio blob in the bounded play cache (LRU). */
export async function putPlayCachedAudio(
  id: string,
  blob: Blob,
  kbps = 0,
): Promise<boolean> {
  if (!supported() || !id || !blob.size || blob.size > PLAY_CACHE_MAX_BYTES) return false
  try {
    const cache = await caches.open(PLAY_CACHE_NAME)
    await cache.put(
      playKey(id),
      new Response(blob, {
        headers: {
          'content-type': blob.type || 'audio/mp4',
          'content-length': String(blob.size),
        },
      }),
    )
    const index = loadIndex()
    index[id] = { size: blob.size, at: Date.now(), kbps }
    // Evict oldest until within song + byte bounds.
    let entries = Object.entries(index).sort((a, b) => a[1].at - b[1].at)
    let total = entries.reduce((sum, [, e]) => sum + e.size, 0)
    while (entries.length > PLAY_CACHE_MAX_SONGS || total > PLAY_CACHE_MAX_BYTES) {
      const [oldId, old] = entries[0]
      if (oldId === id) break
      entries = entries.slice(1)
      total -= old.size
      delete index[oldId]
      await cache.delete(playKey(oldId)).catch(() => false)
    }
    saveIndex(index)
    return true
  } catch {
    return false // quota/private mode — playback/download unaffected
  }
}

const caching = new Set<string>()

/**
 * Background-store a playing song's audio for zero-API downloads later.
 * Never blocks playback. Skipped on Data Saver / save-data, for
 * previews and non-Saavn-CDN URLs, and when already cached. The CDN
 * sends ACAO:* (same route the download button uses), so the blob is
 * readable; if that ever changes the fetch fails quietly and the
 * stream-URL cache path still covers downloads within its TTL.
 */
export async function cachePlayedAudio(
  id: string,
  streamUrl: string,
  opts: { dataSaver?: boolean } = {},
): Promise<void> {
  if (!supported() || !id || opts.dataSaver) return
  if (!/^https:\/\/[a-z0-9.-]*saavncdn\.com\//i.test(streamUrl)) return
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (conn?.saveData) return
  if (caching.has(id)) return
  caching.add(id)
  try {
    if (await getCachedAudio(id)) return
    const res = await fetch(streamUrl, {
      referrerPolicy: 'no-referrer',
      cache: 'force-cache', // reuse bytes the player already fetched
      priority: 'low',
    })
    if (!res.ok) return
    const type = res.headers.get('content-type') || ''
    if (/text\/html/i.test(type)) return
    const blob = await res.blob()
    const expected = Number(res.headers.get('content-length')) || 0
    if (!blob.size || (expected && blob.size < expected)) return // never partial
    await putPlayCachedAudio(id, blob, kbpsOfUrl(streamUrl))
  } catch { /* best effort only */ } finally {
    caching.delete(id)
  }
}

/** Settings → Clear cache: drop the played-audio cache too. */
export async function clearPlayCache(): Promise<void> {
  try {
    if (supported()) await caches.delete(PLAY_CACHE_NAME)
  } catch { /* ignore */ }
  try { localStorage.removeItem(INDEX_KEY) } catch { /* ignore */ }
}
