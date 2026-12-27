import type { Track } from '../../types'
import { albumTitleOf, clearUnresolvable, clearUnresolvableTrack, dedupe, dedupeTitles, hideUnplayable, hiResArtwork, isPreviewDuration, markUnresolvable, pickBestMatch, rankTracks, streamResolveQueries, type MatchMeta } from '../../utils/format.ts'
import { httpJson } from './http.ts'
import { catalogDuration, isExtId, parseExtId, searchArtistCatalog, searchCatalog, type ExtMeta } from './catalog.ts'

/**
 * VIBEIFY API service — Krishna's own VIBEIFY API (Created by Krishna),
 * called ONLY when a song plays/downloads (stream resolution).
 * Browsing/search/discovery use free services only.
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
  // Present when the API provides them; matching also derives the
  // album from a '(From "Album")' title suffix when absent.
  album?: string | { title?: string }
  year?: number
  releaseYear?: number
  explicit?: boolean
}

const cache = new Map<string, { at: number; data: Track[] }>()
const inflight = new Map<string, Promise<Track[]>>()
const streamCache = new Map<string, { at: number; url: string }>()
const streamInflight = new Map<string, Promise<string>>()
const resolveInflight = new Map<string, Promise<string>>()
/** Brief negative cache: a failing/empty query must not spam retries
 *  against the free daily API quota. */
const negativeCache = new Map<string, number>()
const STREAM_TTL = 30 * 60 * 1000 // CDN URLs expire; never serve stale ones
const NEGATIVE_TTL = 60 * 1000

/** Settings → Clear cache: drop in-memory catalog + stream-URL caches. */
export function clearCatalogCache(): void {
  cache.clear()
  streamCache.clear()
  negativeCache.clear()
  resolvedIds.clear()
  clearUnresolvable()
  try {
    localStorage.removeItem(RESOLVED_KEY)
    localStorage.removeItem(RESOLVED_KEY_V1)
  } catch { /* ignore */ }
}
const TTL = 30 * 60 * 1000

/* Play-only rule (Krishna, 2026-12-27): this API is called ONLY when
 * a song plays or downloads. Browsing/search/discovery/lyrics use the
 * free services (iTunes/Deezer/Audius/MusicBrainz/LRCLIB). Prefetch
 * origin is cache-only below — it can never spend API quota. */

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
 * fresh for 6h in IndexedDB and served stale-while-revalidate for up
 * to 7 days; empty lists are never cached (cold-worker quirk below).
 * Stream URLs are never persisted — they expire.
 */
async function fetchJSON(
  url: string,
  signal?: AbortSignal,
  timeoutMs = 10000,
  cacheSearch = false,
  priority: 'high' | 'normal' = 'normal',
): Promise<unknown> {
  // Retry policy lives with the callers that already loop (search x2,
  // stream x3, player) so retries never stack multiplicatively.
  return httpJson(url, {
    signal,
    timeoutMs,
    retries: 0,
    priority,
    ...(cacheSearch
      ? {
          // Cache-first (quota protection): song metadata barely
          // changes, so serve fresh for 6h from IndexedDB, then
          // stale-while-revalidate for up to 7 days — repeat plays
          // of known songs cost zero API calls.
          cacheTtlMs: 6 * 60 * 60 * 1000,
          staleTtlMs: 7 * 24 * 60 * 60 * 1000,
          swr: true,
          shouldCache: (d: unknown) =>
            Array.isArray((d as { tracks?: unknown[] })?.tracks) &&
            ((d as { tracks: unknown[] }).tracks.length > 0),
        }
      : {}),
  })
}

export const normalizeSaavnTracks = (raw: unknown): Track[] => {
  const list = Array.isArray(raw) ? (raw as RawTrack[]) : []
  const tracks = list
    .filter((t) => t && (typeof t.id === 'string' || typeof t.id === 'number') && typeof t.title === 'string' && t.title.trim())
    .map((t) => {
      // Saavn duration is seconds; catalogDuration guards an ms
      // value leaking through as a multi-hour song. No preview
      // rewrite: Saavn has no 30s preview, a short value is real.
      const dur = catalogDuration(t.duration)
      const albumRaw = typeof t.album === 'string' ? t.album : t.album?.title
      const fromAlbum = t.title.match(/\(From\s+"([^"]+)"/i)?.[1]
      const year = Number(t.releaseYear ?? t.year)
      return {
        id: String(t.id),
        title: t.title,
        artist: typeof t.artist === 'string' && t.artist.trim() ? t.artist : 'Unknown artist',
        album: (typeof albumRaw === 'string' && albumRaw.trim() ? albumRaw.trim() : fromAlbum?.trim()) || undefined,
        releaseYear: Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : undefined,
        explicit: typeof t.explicit === 'boolean' ? t.explicit : undefined,
        duration: dur,
        source: 'saavn' as const,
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
  return rankTracks(hideUnplayable(await searchCatalog(query, 0, signal)), query)
}

/** Private Saavn search — stream resolution only, never discovery. */
async function searchSaavn(rawQuery: string, signal?: AbortSignal): Promise<Track[]> {
  // Input cap at the service boundary too (UI already caps at 120):
  // no caller can push an unbounded query into the catalog API.
  const query = typeof rawQuery === 'string' ? rawQuery.slice(0, 120).replace(/\s+/g, ' ').trim() : ''
  const q = query.toLowerCase()
  if (!q) return []
  const hit = cache.get(q)
  if (hit && Date.now() - hit.at < TTL) {
    cache.delete(q) // LRU touch: hot queries survive eviction
    cache.set(q, hit)
    return hit.data
  }
  const failedAt = negativeCache.get(q)
  if (failedAt && Date.now() - failedAt < NEGATIVE_TTL) return []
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
          // Resolve search IS playback: high priority so a 429
          // cooldown waits-and-tries instead of failing fast into a
          // false "Full song unavailable" skip cascade.
          'high',
        )) as { tracks?: RawTrack[] }
        const tracks = dedupe(normalizeSaavnTracks(data.tracks || []))
        // The catalog occasionally answers 200 with an empty list on the
        // first hit (cold worker); treat that as transient and retry once
        // instead of caching/showing "0 songs".
        if (!tracks.length && attempt === 0) {
          await new Promise((r) => setTimeout(r, 600))
          continue
        }
        if (tracks.length) {
          negativeCache.delete(q)
          if (cache.size > 80) cache.delete(cache.keys().next().value as string)
          cache.set(q, { at: Date.now(), data: tracks })
        } else {
          if (negativeCache.size > 80) negativeCache.delete(negativeCache.keys().next().value as string)
          negativeCache.set(q, Date.now())
        }
        return tracks
      } catch (e) {
        lastErr = e
        if (signal?.aborted || isAbortError(e)) throw e
        // Transient failure (timeout/5xx/network): auto-retry once.
        if (attempt === 0) await new Promise((r) => setTimeout(r, 650))
      }
    }
    // Errors are NOT negative-cached: a 429/cooldown/network blip
    // remembered for 60s turned every retry (and the next songs in
    // the queue) into an instant empty result and a false
    // unavailable toast. Only genuinely empty answers are cached.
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
  if (first.length >= min) return rankTracks(hideUnplayable(dedupe(first)), query)
  // Two widening lanes are enough; four doubled the request count of
  // every thin row on Home for near-identical pools.
  const extra = await Promise.allSettled([
    searchCatalog(`best of ${query}`, 0, signal),
    searchCatalog(query, 1, signal),
  ])
  return rankTracks(hideUnplayable(dedupe([...first, ...extra.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))])), query)
}

/** Artist page pool (iTunes+Deezer+Audius), paginated for infinite scroll. */
export async function searchArtist(name: string, page = 0, signal?: AbortSignal): Promise<Track[]> {
  return rankTracks(hideUnplayable(dedupe(await searchArtistCatalog(name, page, signal))), name, { artistIntent: true })
}

/** Distinct English titles, one best track each (catalog returns covers). */
export async function englishHits(): Promise<Track[]> {
  // Was 14 title searches x3 sources = 42 requests freezing Home.
  const results = await Promise.allSettled([
    searchCatalog('english hits songs', 0),
    searchCatalog('top english songs', 0),
  ])
  const pool = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  return hideUnplayable(dedupeTitles(pool)).slice(0, 14)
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

/**
 * Cache-only peek: a still-fresh stream URL with ZERO network, or
 * null. Download uses this to decide between a cached-audio save and
 * a CDN fetch that costs no Cloudflare API call.
 */
export function peekStreamCache(id: string, kbps?: number, matchMeta?: MatchMeta): string | null {
  if (!id || typeof id !== 'string') return null
  let key = id
  if (isExtId(id)) {
    loadResolved()
    const known = resolvedIds.get(resolvedKey(id, matchMeta))
    if (!known) return null
    key = known.split('|')[0]
  }
  const hit = streamCache.get(key)
  if (hit && Date.now() - hit.at < STREAM_TTL) return applyQuality(hit.url, kbps)
  return null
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
  // Legacy position kept for callers; previews are NEVER returned
  // for playback, download or offline (Krishna, 2026-12-27).
  _allowPreview = false,
  // Prefetch/warm-up callers pass 'prefetch': cache-only, zero network
  // (play-only rule). Playback/download/offline resolve for real.
  origin: 'playback' | 'prefetch' = 'playback',
  // Stored-track metadata (album/duration/year) so same-title songs
  // resolve to the right recording even for legacy ext1 ids.
  matchMeta?: MatchMeta,
): Promise<string> {
  if (!id || typeof id !== 'string' || id.length > 512 || /[\s/\\]/.test(id)) throw new Error('Stream unavailable for this track')
  if (origin === 'prefetch') {
    const hit = !force ? streamCache.get(id) : undefined
    if (hit && Date.now() - hit.at < STREAM_TTL) return applyQuality(hit.url, kbps)
    throw new Error('Prefetch disabled: API is play-only')
  }
  if (isExtId(id)) return resolveExternalStream(id, force, kbps, tries, timeoutMs, matchMeta)
  if (!force) {
    const hit = streamCache.get(id)
    if (hit && Date.now() - hit.at < STREAM_TTL) return applyQuality(hit.url, kbps)
    // Prefetch + play of the same track share one network call.
    const pending = streamInflight.get(id)
    if (pending) return applyQuality(await pending, kbps)
  }
  const run = (async (): Promise<string> => {
    let lastErr: unknown
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        const data = (await fetchJSON(
          `${BASE}/api/stream?id=${encodeURIComponent(id)}`,
          undefined,
          timeoutMs,
          false,
          'high', // playback resolution jumps the host queue
        )) as { url?: string; quality?: string }
        if (!data.url || typeof data.url !== 'string' || !/^https:\/\//i.test(data.url)) {
          throw new Error('Stream unavailable for this track')
        }
        if (streamCache.size > 200) streamCache.delete(streamCache.keys().next().value as string)
        streamCache.set(id, { at: Date.now(), url: data.url })
        return data.url
      } catch (e) {
        lastErr = e
        if (attempt < tries - 1) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
      }
    }
    throw new Error(friendlyApiError(lastErr, 'Stream unavailable for this track'))
  })()
  if (!force) {
    streamInflight.set(id, run)
    run.finally(() => streamInflight.delete(id)).catch(() => {})
  }
  return applyQuality(await run, kbps)
}


/**
 * External catalog track (iTunes/Deezer): find the same FULL song on
 * Saavn by title+artist and stream that. No preview fallback exists:
 * no confident full match means FullSongUnavailable, never 30s.
 * Resolved Saavn id is cached against the external id.
 */
const resolvedIds = new Map<string, string>()

/* Persistent ext->Saavn id mapping (localStorage, versioned, bounded):
 * after the first play, the same song resolves with zero search calls
 * even across reloads/days — only the stream call remains. Keys are
 * hashed so titles/artists are never stored in plain text. */
/* v2 (2026-12-27): v1 mappings were made by title+artist-only
 * matching and can point at a same-name different song forever.
 * They are discarded, never migrated; songs re-resolve once with
 * album/duration evidence and cache again under v2. */
const RESOLVED_KEY = 'vibeify-resolved-v2'
const RESOLVED_KEY_V1 = 'vibeify-resolved-v1'
/** Mapping key: id + album/duration/year, so two same-title songs
 *  (even sharing a legacy ext1 id) never share a resolved Saavn id. */
const resolvedKey = (id: string, meta?: MatchMeta | ExtMeta | null): string => {
  const m = meta ?? parseExtId(id)
  return hashId(`${id}|${(m?.album || '').toLowerCase()}|${m?.duration || 0}|${m?.releaseYear || 0}`)
}
const hashId = (input: string): string => {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}-${input.length}`
}
let resolvedLoaded = false
function loadResolved(): void {
  if (resolvedLoaded) return
  resolvedLoaded = true
  try {
    localStorage.removeItem(RESOLVED_KEY_V1)
    const raw = localStorage.getItem(RESOLVED_KEY)
    if (!raw || raw.length > 128 * 1024) return
    const obj = JSON.parse(raw) as Record<string, unknown>
    for (const [k, v] of Object.entries(obj).slice(-300)) {
      if (typeof v === 'string' && v && v.length <= 80) resolvedIds.set(k, v)
    }
  } catch { /* private mode / corrupt — memory map still works */ }
}
let saveTimer: ReturnType<typeof setTimeout> | null = null
function saveResolved(): void {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    try {
      localStorage.setItem(RESOLVED_KEY, JSON.stringify(Object.fromEntries([...resolvedIds].slice(-300))))
    } catch { /* quota — ignore */ }
  }, 1000)
}
/**
 * Canonical duration learned from a previous Saavn resolution, or 0.
 * Zero network: memory/localStorage mapping only.
 */
export function peekResolvedDuration(id: string, matchMeta?: MatchMeta): number {
  if (!id || !isExtId(id)) return 0
  loadResolved()
  const raw = resolvedIds.get(resolvedKey(id, matchMeta))
  const dur = Number(raw?.split('|')[1])
  return Number.isFinite(dur) && dur > 0 ? dur : 0
}

async function resolveExternalStream(
  id: string, force: boolean, kbps?: number, tries = 3, timeoutMs = 10000,
  matchMeta?: MatchMeta,
): Promise<string> {
  const key = resolvedKey(id, matchMeta)
  if (!force) {
    const pending = resolveInflight.get(key)
    if (pending) return applyQuality(await pending, kbps)
  }
  const run = resolveExternalStreamInner(id, force, kbps, tries, timeoutMs, matchMeta)
  if (!force) {
    resolveInflight.set(key, run)
    run.finally(() => resolveInflight.delete(key)).catch(() => {})
  }
  return run
}

async function resolveExternalStreamInner(
  id: string, force: boolean, kbps?: number, tries = 3, timeoutMs = 10000,
  matchMeta?: MatchMeta,
): Promise<string> {
  loadResolved()
  const parsed = parseExtId(id)
  // Stored-track metadata wins over the id payload: it is what the
  // listener sees (album/duration/year on the card they tapped).
  const meta: ExtMeta | null = parsed
    ? {
        ...parsed,
        ...(matchMeta?.album ? { album: matchMeta.album } : {}),
        ...(matchMeta?.duration && !isPreviewDuration(matchMeta.duration) ? { duration: matchMeta.duration } : {}),
        ...(matchMeta?.releaseYear ? { releaseYear: matchMeta.releaseYear } : {}),
        ...(typeof matchMeta?.explicit === 'boolean' ? { explicit: matchMeta.explicit } : {}),
      }
    : null
  const key = resolvedKey(id, meta)
  const known = resolvedIds.get(key)
  if (known && !force) return getStreamUrl(known.split('|')[0], force, kbps, tries, timeoutMs)
  if (meta) {
    // Title+artist first (one search call in the common case);
    // later variants (lead artist, album, bare title,
    // transliteration-folded) run only when no confident full
    // match was found yet.
    const queries = streamResolveQueries(meta)
    let searchFailed = false
    for (const q of queries) {
      try {
        const found = await searchSaavn(q)
        // Never silently play a wrong track: the old code fell back
        // to found[0] when no title matched. Now a candidate must
        // clear the confidence bar (same song + same version tags);
        // otherwise the next query variant / unavailable path runs.
        const match = pickBestMatch(meta, found.filter((t) => !isExtId(t.id)))
        if (match) {
          // It resolves full after all — heal any stale verdict.
          clearUnresolvableTrack({ ...meta, id })
          if (resolvedIds.size > 300) resolvedIds.delete(resolvedIds.keys().next().value as string)
          // Persist the resolved Saavn duration beside the id
          // ("id|286"): it is the canonical full-song length and
          // wins over an implausible/preview catalog duration on
          // the next play, before stream metadata even loads.
          resolvedIds.set(key, match.duration > 0 ? `${match.id}|${Math.round(match.duration)}` : match.id)
          saveResolved()
          return getStreamUrl(match.id, force, kbps, tries, timeoutMs)
        }
      } catch {
        // A failed search (429/cooldown/network) is not proof the
        // full song does not exist. Remember it: if no variant
        // matches and searches errored, surface a retryable stream
        // error so the player retries instead of toasting
        // unavailable and skipping through the whole queue.
        searchFailed = true
      }
    }
    if (searchFailed) throw new Error('Stream unavailable for this track')
    // Every variant searched cleanly, no confident full match:
    // this recording is not upstream. Remember it so the song
    // leaves listings instead of toasting on every click.
    markUnresolvable({ ...meta, id })
  } else {
    markUnresolvable({ id, title: '', artist: '' })
  }
  throw new Error('Full song unavailable')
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
