import type { Track } from '../../types'
import { albumTitleOf, dedupe, dedupeTitles, hiResArtwork, matchConfidence, rankTracks } from '../../utils/format.ts'
import { httpJson } from './http.ts'
import { isExtId, parseExtId, previewFor, searchArtistCatalog, searchCatalog } from './catalog.ts'

/**
 * VIBEIFY API service — Krishna's own VIBEIFY API (Created by Krishna),
 * the primary API for search/stream resolution on this website.
 * Verified live API (2026-12-27):
 *   GET https://vibeify-backup-api.rishabh951932.workers.dev/api/search?q=<query>
 *     -> { tracks: [{ id, title, artist, duration, artworkURL, albumArtworkURL }] }
 *   GET https://vibeify-backup-api.rishabh951932.workers.dev/api/stream?id=<trackId>
 *     -> { url, quality: "320kbps" }
 *   CORS: *  (browser calls from GitHub Pages work)
 * The API also serves album/artist/playlist/lyrics/trending/charts/
 * new-releases/top-playlists/home/recommendations/autocomplete; this
 * module uses search + stream only, catalog/recommendations stay with
 * iTunes + Deezer + Audius, and lyrics come from LRCLIB
 * (src/services/lyrics.ts) — never invented.
 */
const BASE = 'https://vibeify-backup-api.rishabh951932.workers.dev'

interface RawTrack {
  id: string
  title: string
  artist: string
  duration: number
  artworkURL?: string
  albumArtworkURL?: string
}

const cache = new Map<string, { at: number; data: Track[] }>()
const inflight = new Map<string, Promise<Track[]>>()
const streamCache = new Map<string, { at: number; url: string }>()
const STREAM_TTL = 30 * 60 * 1000 // CDN URLs expire; never serve stale ones

/** Settings → Clear cache: drop in-memory catalog + stream-URL caches. */
export function clearCatalogCache(): void {
  cache.clear()
  streamCache.clear()
}
const TTL = 5 * 60 * 1000

/** True for user/navigation aborts — these must never surface as errors. */
export const isAbortError = (e: unknown): boolean =>
  e instanceof Error &&
  (e.name === 'AbortError' || /signal is aborted|aborted without reason/i.test(e.message))

/** Friendly message for API failures; abort noise never reaches the UI. */
export function friendlyApiError(_e: unknown, fallback = 'Could not load songs. Check your connection and try again.'): string {
  // Always generic: raw error text can carry URLs/internal details.
  return fallback
}

/**
 * All transport goes through the centralized client (rate limit,
 * timeout, retry, TTL cache — see ./http). Search results are cached
 * fresh for 10 min and served stale for a day if the network/provider
 * is down; empty lists are never cached (cold-worker quirk below).
 * Stream URLs are never persisted — they expire.
 */
async function fetchJSON(
  url: string,
  signal?: AbortSignal,
  timeoutMs = 10000,
  cacheSearch = false,
): Promise<unknown> {
  // Retry policy lives with the callers that already loop (search x2,
  // stream x3, player) so retries never stack multiplicatively.
  return httpJson(url, {
    signal,
    timeoutMs,
    retries: 0,
    ...(cacheSearch
      ? {
          cacheTtlMs: 10 * 60 * 1000,
          staleTtlMs: 24 * 60 * 60 * 1000,
          shouldCache: (d: unknown) =>
            Array.isArray((d as { tracks?: unknown[] })?.tracks) &&
            ((d as { tracks: unknown[] }).tracks.length > 0),
        }
      : {}),
  })
}

const normalize = (raw: unknown): Track[] => {
  const list = Array.isArray(raw) ? (raw as RawTrack[]) : []
  const tracks = list
    .filter((t) => t && (typeof t.id === 'string' || typeof t.id === 'number') && typeof t.title === 'string' && t.title.trim())
    .map((t) => {
      const dur = Number(t.duration)
      return {
        id: String(t.id),
        title: t.title,
        artist: typeof t.artist === 'string' && t.artist.trim() ? t.artist : 'Unknown artist',
        duration: Number.isFinite(dur) && dur > 0 ? dur : 0,
        artwork: hiResArtwork(typeof t.artworkURL === 'string' ? t.artworkURL : typeof t.albumArtworkURL === 'string' ? t.albumArtworkURL : '') || '',
        albumArtwork: hiResArtwork(typeof t.albumArtworkURL === 'string' ? t.albumArtworkURL : '') || undefined,
      }
    })
  // Catalog quirk: unrelated tracks often share one generic poster.
  // When the same artwork repeats across different albums but a track
  // has a distinct album cover, prefer the album cover for that row.
  const counts = new Map<string, number>()
  for (const t of tracks) if (t.artwork) counts.set(t.artwork, (counts.get(t.artwork) || 0) + 1)
  const albumsByArt = new Map<string, Set<string>>()
  for (const t of tracks) {
    if (!t.artwork) continue
    const set = albumsByArt.get(t.artwork) || new Set<string>()
    set.add(albumTitleOf(t).toLowerCase())
    albumsByArt.set(t.artwork, set)
  }
  return tracks.map((t) =>
    t.artwork &&
    (counts.get(t.artwork) || 0) >= 2 &&
    (albumsByArt.get(t.artwork)?.size || 0) > 1 &&
    t.albumArtwork &&
    t.albumArtwork !== t.artwork
      ? { ...t, artwork: t.albumArtwork }
      : t,
  )
}

/**
 * Recommendation/discovery catalog: iTunes + Deezer ONLY (Krishna,
 * 2026-12-26). Saavn is no longer a recommendation/search source;
 * it is used solely to resolve a full-song stream for a track the
 * listener already picked (see resolveExternalStream below).
 */
export async function searchTracks(rawQuery: string, signal?: AbortSignal): Promise<Track[]> {
  const query = typeof rawQuery === 'string' ? rawQuery.slice(0, 120) : ''
  if (!query.trim()) return []
  return rankTracks(await searchCatalog(query, 0, signal), query)
}

/** Private Saavn search — stream resolution only, never discovery. */
async function searchSaavn(rawQuery: string, signal?: AbortSignal): Promise<Track[]> {
  // Input cap at the service boundary too (UI already caps at 120):
  // no caller can push an unbounded query into the catalog API.
  const query = typeof rawQuery === 'string' ? rawQuery.slice(0, 120) : ''
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hit = cache.get(q)
  if (hit && Date.now() - hit.at < TTL) return hit.data
  const existing = inflight.get(q)
  if (existing && !signal) return existing

  const run = (async () => {
    let lastErr: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = (await fetchJSON(
          `${BASE}/api/search?q=${encodeURIComponent(query)}`,
          signal,
          10000,
          true,
        )) as { tracks?: RawTrack[] }
        const tracks = dedupe(normalize(data.tracks || []))
        // The catalog occasionally answers 200 with an empty list on the
        // first hit (cold worker); treat that as transient and retry once
        // instead of caching/showing "0 songs".
        if (!tracks.length && attempt === 0) {
          await new Promise((r) => setTimeout(r, 600))
          continue
        }
        if (tracks.length) {
          if (cache.size > 80) cache.delete(cache.keys().next().value as string)
          cache.set(q, { at: Date.now(), data: tracks })
        }
        return tracks
      } catch (e) {
        lastErr = e
        if (signal?.aborted || isAbortError(e)) throw e
        // Transient failure (timeout/5xx/network): auto-retry once.
        if (attempt === 0) await new Promise((r) => setTimeout(r, 650))
      }
    }
    throw new Error(friendlyApiError(lastErr, 'Search failed. Check your connection and try again.'))
  })()

  if (!signal) {
    inflight.set(q, run)
    run.finally(() => inflight.delete(q)).catch(() => {})
  }
  return run
}

/** Search iTunes+Deezer, widening with related queries if thin. */
export async function searchRich(query: string, min = 14, signal?: AbortSignal): Promise<Track[]> {
  let first: Track[]
  try {
    first = await searchCatalog(query, 0, signal)
  } catch (e) {
    if (signal?.aborted || isAbortError(e)) throw e
    await new Promise((r) => setTimeout(r, 700))
    if (signal?.aborted) throw e
    first = await searchCatalog(query, 0, signal)
  }
  if (first.length >= min) return rankTracks(dedupe(first), query)
  // Two widening lanes are enough; four doubled the request count of
  // every thin row on Home for near-identical pools.
  const extra = await Promise.allSettled([
    searchCatalog(`best of ${query}`, 0, signal),
    searchCatalog(query, 1, signal),
  ])
  return rankTracks(dedupe([...first, ...extra.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))]), query)
}

/** Artist page pool (iTunes+Deezer+Audius), paginated for infinite scroll. */
export async function searchArtist(name: string, page = 0, signal?: AbortSignal): Promise<Track[]> {
  return rankTracks(dedupe(await searchArtistCatalog(name, page, signal)), name, { artistIntent: true })
}

/** Distinct English titles, one best track each (catalog returns covers). */
export async function englishHits(): Promise<Track[]> {
  // Was 14 title searches x3 sources = 42 requests freezing Home.
  const results = await Promise.allSettled([
    searchCatalog('english hits songs', 0),
    searchCatalog('top english songs', 0),
  ])
  const pool = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  return dedupeTitles(pool).slice(0, 14)
}

/**
 * Saavn CDN serves the same track at several bitrates via the filename
 * suffix (…_96.mp4 / …_160.mp4 / …_320.mp4 — all verified live).
 * Rewrite the suffix to the chosen quality; unknown shapes pass through.
 */
export function applyQuality(url: string, kbps?: number): string {
  if (!kbps) return url
  return url.replace(/_(\d+)(\.(?:mp4|m4a))(\?.*)?$/i, `_${kbps}$2$3`)
}

export async function getStreamUrl(
  id: string,
  force = false,
  kbps?: number,
  // Player path passes tries=1 + a shorter timeout: loadAndPlay owns
  // the retry loop there, so internal retries would stack 3x3 fetches
  // and leave the UI buffering with no error for over a minute.
  tries = 3,
  timeoutMs = 10000,
  // Download/offline pass false: a 30s preview must never be saved
  // as if it were the full song when no Saavn match exists.
  allowPreview = true,
): Promise<string> {
  if (!id || typeof id !== 'string' || id.length > 512 || /[\s/\\]/.test(id)) throw new Error('Stream unavailable for this track')
  if (isExtId(id)) return resolveExternalStream(id, force, kbps, tries, timeoutMs, allowPreview)
  if (!force) {
    const hit = streamCache.get(id)
    if (hit && Date.now() - hit.at < STREAM_TTL) return applyQuality(hit.url, kbps)
  }
  let lastErr: unknown
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const data = (await fetchJSON(`${BASE}/api/stream?id=${encodeURIComponent(id)}`, undefined, timeoutMs)) as {
        url?: string
        quality?: string
      }
      if (!data.url || typeof data.url !== 'string' || !/^https:\/\//i.test(data.url)) {
        throw new Error('Stream unavailable for this track')
      }
      if (streamCache.size > 200) streamCache.delete(streamCache.keys().next().value as string)
      streamCache.set(id, { at: Date.now(), url: data.url })
      return applyQuality(data.url, kbps)
    } catch (e) {
      lastErr = e
      if (attempt < tries - 1) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
    }
  }
  throw new Error(friendlyApiError(lastErr, 'Stream unavailable for this track'))
}


/**
 * External catalog track (iTunes/Deezer): find the same song on Saavn
 * by title+artist and stream that; 30s preview only if Saavn has no
 * match. Resolved Saavn id is cached against the external id.
 */
const resolvedIds = new Map<string, string>()
async function resolveExternalStream(
  id: string, force: boolean, kbps?: number, tries = 3, timeoutMs = 10000, allowPreview = true,
): Promise<string> {
  const known = resolvedIds.get(id)
  if (known && !force) return getStreamUrl(known, force, kbps, tries, timeoutMs)
  const meta = parseExtId(id)
  if (meta) {
    const queries = [`${meta.title} ${meta.artist}`, meta.title]
    for (const q of queries) {
      try {
        const found = await searchSaavn(q)
        // Never silently play a wrong track: the old code fell back
        // to found[0] when no title matched. Now a candidate must
        // clear the confidence bar (same song + same version tags);
        // otherwise the preview / unavailable path is used instead.
        const match = found
          .map((t) => ({ t, score: matchConfidence(meta, t) }))
          .filter((x) => x.score >= 60 && !isExtId(x.t.id))
          .sort((a, b) => b.score - a.score)[0]?.t
        if (match && !isExtId(match.id)) {
          if (resolvedIds.size > 300) resolvedIds.delete(resolvedIds.keys().next().value as string)
          resolvedIds.set(id, match.id)
          return getStreamUrl(match.id, force, kbps, tries, timeoutMs)
        }
      } catch { /* try next query / preview */ }
    }
  }
  const preview = allowPreview ? previewFor(id) : undefined
  if (preview) return preview
  throw new Error('Stream unavailable for this track')
}

export const COLLECTIONS: Record<string, { title: string; query: string; blurb: string }> = {
  trending: { title: 'Trending Now', query: 'trending hindi songs', blurb: 'What India is playing right now.' },
  'new-releases': { title: 'New Releases', query: 'new hindi songs 2026', blurb: 'Fresh from the studio.' },
  romantic: { title: 'Romantic', query: 'romantic hindi songs', blurb: 'For the heart.' },
  sad: { title: 'Sad', query: 'sad hindi songs', blurb: 'When words are not enough.' },
  party: { title: 'Party', query: 'punjabi party songs', blurb: 'Full volume only.' },
  workout: { title: 'Workout', query: 'workout motivation songs', blurb: 'One more rep.' },
  chill: { title: 'Chill', query: 'chill lofi hindi', blurb: 'Slow down.' },
  indie: { title: 'Indie', query: 'indie hindi songs', blurb: 'Independent voices.' },
  bollywood: { title: 'Bollywood', query: 'bollywood hits', blurb: 'The big screen sound.' },
  bhojpuri: { title: 'Bhojpuri', query: 'bhojpuri hits songs', blurb: 'Regional fire.' },
  punjabi: { title: 'Punjabi', query: 'punjabi hits', blurb: 'Punjabi to the world.' },
  english: { title: 'English', query: 'english hits', blurb: 'Global chart energy.' },
  instrumental: { title: 'Instrumental', query: 'instrumental music', blurb: 'No words needed.' },
  happy: { title: 'Happy', query: 'happy upbeat hindi songs', blurb: 'Instant sunshine.' },
  energetic: { title: 'Energetic', query: 'energetic dance songs', blurb: 'Move.' },
  relaxed: { title: 'Relaxed', query: 'relaxing hindi songs', blurb: 'Breathe out.' },
  focus: { title: 'Focus', query: 'focus instrumental study', blurb: 'Deep work, deep sound.' },
  'late-night': { title: 'Late Night', query: 'late night hindi songs', blurb: 'After midnight.' },
  nostalgic: { title: 'Nostalgic', query: '90s hindi classics', blurb: 'Old gold.' },
  arijit: { title: 'Arijit Singh', query: 'arijit singh', blurb: 'The voice of a generation.' },
}
