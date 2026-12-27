import type { Track } from '../../types'
import { dedupe, isPreviewDuration } from '../../utils/format.ts'
import { httpJson } from './http.ts'

/**
 * Extra free catalog APIs (no key, no account) so Home/Search load far
 * more songs than the Saavn worker alone returns:
 *   iTunes Search  https://itunes.apple.com/search?term=&media=music
 *                  &entity=song&limit=50&country=IN  (CORS-enabled)
 *   Deezer         https://api.deezer.com/search?q=&limit=50&index=
 *                  (no CORS -> supported JSONP mode, same as artist
 *                  photos in services/artistImage.ts)
 *   Audius         discoveryprovider.audius.co/v1/tracks/search (CORS, no key)
 *   MusicBrainz    musicbrainz.org/ws/2/recording + Cover Art Archive
 *                  artwork, thin-result metadata fallback only.
 * These are catalog/metadata only. Playback still resolves through the
 * Saavn API by title+artist match (see getStreamUrl in ./saavn); the
 * 30s preview URL is kept only as a last-resort fallback.
 */

// Global gate: Home+reco used to fire ~100 catalog requests at once,
// freezing phones (JSONP script parse + JSON + dedupe on main thread).
// Max 3 source requests in flight; rest queue. Search results cached
// + inflight-shared so Home rows and reco pools reuse one fetch.
let activeReq = 0
const reqQueue: (() => void)[] = []
async function gated<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const maxReq = typeof document !== 'undefined' && document.documentElement.dataset.perf === 'lite' ? 2 : 3
  if (activeReq >= maxReq) {
    // Slot is handed over directly on release (activeReq unchanged),
    // so a new caller can never jump in and push past the max-3 cap
    // in the gap before the waiter resumes. Aborted waiters leave
    // the queue instead of running a request nobody wants anymore.
    await new Promise<void>((resolve, reject) => {
      const grant = () => { signal?.removeEventListener('abort', onAbort); resolve() }
      const onAbort = () => {
        const i = reqQueue.indexOf(grant)
        if (i >= 0) reqQueue.splice(i, 1)
        reject(new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      reqQueue.push(grant)
    })
  } else {
    activeReq++
  }
  try {
    return await fn()
  } finally {
    const next = reqQueue.shift()
    if (next) next() // hand the slot over; count stays the same
    else activeReq--
  }
}
/* Cache-first catalog pools: fresh 30 min, then stale-while-revalidate
 * for 6 h — a repeat Home/search/artist visit answers instantly from
 * memory and refreshes once in the background, so the free catalog
 * APIs (and Krishna's own API quota downstream) are not re-hit for
 * rows the listener already has. Background refresh only updates the
 * cache; it never re-renders Home. Empty pools are remembered for
 * 60 s only, so a transient failure cannot hide songs for half an
 * hour but a genuinely empty query does not spam retries either. */
const CATALOG_FRESH_MS = 30 * 60 * 1000
const CATALOG_STALE_MS = 6 * 60 * 60 * 1000
const CATALOG_EMPTY_MS = 60 * 1000

interface SwrCache<T> {
  get: (key: string, load: () => Promise<T>, signal?: AbortSignal) => Promise<T>
  clear: () => void
}

function createSwrCache<T>(maxEntries: number, isEmpty: (data: T) => boolean): SwrCache<T> {
  const entries = new Map<string, { at: number; data: T }>()
  const inflight = new Map<string, Promise<T>>()
  const start = (key: string, load: () => Promise<T>): Promise<T> => {
    const existing = inflight.get(key)
    if (existing) return existing
    const run = load()
      .then((data) => {
        if (entries.size >= maxEntries && !entries.has(key)) {
          // Evict the oldest quarter, never clear everything.
          for (const oldest of [...entries.keys()].slice(0, Math.ceil(maxEntries / 4))) {
            entries.delete(oldest)
          }
        }
        entries.set(key, { at: Date.now(), data })
        return data
      })
      .finally(() => inflight.delete(key))
    inflight.set(key, run)
    return run
  }
  return {
    get(key, load, signal) {
      const hit = entries.get(key)
      if (hit) {
        const age = Date.now() - hit.at
        const freshMs = isEmpty(hit.data) ? CATALOG_EMPTY_MS : CATALOG_FRESH_MS
        if (age < freshMs) return Promise.resolve(hit.data)
        if (age < CATALOG_STALE_MS && !isEmpty(hit.data)) {
          // Serve stale instantly; one shared background refresh.
          void start(key, load).catch(() => {})
          return Promise.resolve(hit.data)
        }
      }
      const run = start(key, load)
      if (!signal) return run
      // Share across signal/no-signal callers (Home row + reco pool
      // for the same query used to fetch twice). Aborting only ends
      // this caller's wait; the shared fetch keeps serving others.
      return new Promise<T>((resolve, reject) => {
        if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
        const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
        signal.addEventListener('abort', onAbort, { once: true })
        run.then(
          (v) => { signal.removeEventListener('abort', onAbort); resolve(v) },
          (e) => { signal.removeEventListener('abort', onAbort); reject(e) },
        )
      })
    },
    clear() {
      entries.clear()
      inflight.clear()
    },
  }
}

const catalogPoolCache = createSwrCache<Track[]>(120, (d) => d.length === 0)
const artistPoolCache = createSwrCache<Track[]>(60, (d) => d.length === 0)

/** Settings → Clear cache: drop the in-memory catalog pools. */
export function clearExternalCatalogCache(): void {
  catalogPoolCache.clear()
  artistPoolCache.clear()
  deezerCache.clear()
  deezerInflight.clear()
}

const b64url = (s: string): string => {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  bytes.forEach((b) => { bin += String.fromCharCode(b) })
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const unb64url = (s: string): string => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

/** External-catalog id carrying the recording identity, so a
 *  liked/queued track still resolves after reload with no registry
 *  AND same-title songs stay distinct. Format:
 *  ext2.<b64url title>.<b64url artist>.<b64url album|->.<duration s>.
 *       <release year|0>.<explicit -|0|1>
 *  ext1 (title+artist only) ids from older saves still parse, with
 *  album/duration unknown — callers pass the stored track metadata
 *  as an override so those resolve with full evidence too. */
export interface ExtMeta {
  title: string
  artist: string
  album?: string
  duration?: number
  releaseYear?: number
  explicit?: boolean
}
export const extId = (
  title: string,
  artist: string,
  meta: { album?: string; duration?: number; releaseYear?: number; explicit?: boolean } = {},
): string => {
  const album = (meta.album || '').trim().slice(0, 80)
  const duration = Number.isFinite(meta.duration) && (meta.duration as number) > 0
    ? Math.round(meta.duration as number) : 0
  const year = Number.isInteger(meta.releaseYear) ? (meta.releaseYear as number) : 0
  const explicit = typeof meta.explicit === 'boolean' ? (meta.explicit ? '1' : '0') : '-'
  return `ext2.${b64url(title.slice(0, 100))}.${b64url(artist.slice(0, 100))}.${album ? b64url(album) : '-'}.${duration}.${year}.${explicit}`
}
export const isExtId = (id: string): boolean => id.startsWith('ext1.') || id.startsWith('ext2.')
export function parseExtId(id: string): ExtMeta | null {
  const parts = id.split('.')
  try {
    if (parts[0] === 'ext1' && parts.length === 3) {
      const title = unb64url(parts[1])
      const artist = unb64url(parts[2])
      return title ? { title, artist } : null
    }
    if (parts[0] === 'ext2' && parts.length === 7) {
      const title = unb64url(parts[1])
      const artist = unb64url(parts[2])
      if (!title) return null
      const album = parts[3] && parts[3] !== '-' ? unb64url(parts[3]) : undefined
      const duration = Number(parts[4]) > 0 ? Number(parts[4]) : undefined
      const releaseYear = Number(parts[5]) >= 1900 ? Number(parts[5]) : undefined
      const explicit = parts[6] === '1' ? true : parts[6] === '0' ? false : undefined
      return { title, artist, album, duration, releaseYear, explicit }
    }
    return null
  } catch {
    return null
  }
}

/** Preview fallback registry (session-only; previews expire). */
const previews = new Map<string, string>()
export const previewFor = (id: string): string | undefined => previews.get(id)
const rememberPreview = (id: string, url?: string) => {
  if (url && /^https:\/\//i.test(url)) {
    if (previews.size > 400) previews.delete(previews.keys().next().value as string)
    previews.set(id, url)
  }
}

/** Year from an ISO-ish catalog date ("2026-01-15", "2026"); junk -> undefined. */
const releaseYearOf = (v?: string): number | undefined => {
  const y = Number(String(v || '').slice(0, 4))
  return Number.isInteger(y) && y >= 1900 && y <= 2100 ? y : undefined
}

/**
 * Canonical catalog duration in seconds. Unit guard: a value that
 * only makes sense as milliseconds (>3h in "seconds") is converted,
 * so an ms/s mix-up can never display as a 79-hour song. For the
 * preview sources (iTunes/Deezer) a ~30s value beside a preview URL
 * is the preview length, not the song: unknown (0) until another
 * copy or the resolved stream states the real full duration.
 */
export function catalogDuration(
  raw: unknown,
  opts: { millis?: boolean; previewSource?: boolean; hasPreview?: boolean } = {},
): number {
  let n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  if (opts.millis) n = n >= 3600 ? n / 1000 : n
  else if (n > 3 * 3600) n = n / 1000
  const seconds = Math.round(n)
  if (seconds <= 0 || seconds > 3 * 3600) return 0
  if (opts.previewSource && opts.hasPreview && isPreviewDuration(seconds)) return 0
  return seconds
}

export interface ItunesResult {
  trackName?: string
  artistName?: string
  collectionName?: string
  trackTimeMillis?: number
  artworkUrl100?: string
  previewUrl?: string
  releaseDate?: string
  kind?: string
  trackExplicitness?: string
}

async function itunesSearch(query: string, limit: number, signal?: AbortSignal): Promise<Track[]> {
  const url =
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}` +
    `&media=music&entity=song&limit=${limit}&country=IN`
  const data = (await httpJson(url, {
    signal, timeoutMs: 9000, retries: 1,
    cacheTtlMs: 30 * 60 * 1000, staleTtlMs: 24 * 60 * 60 * 1000, swr: true,
    shouldCache: (d: unknown) => Array.isArray((d as { results?: unknown[] })?.results),
  })) as { results?: ItunesResult[] }
  return (data.results || [])
    .filter((r) => r.trackName?.trim() && r.artistName?.trim())
    .map(mapItunesResult)
}

export function mapItunesResult(r: ItunesResult): Track {
      const title = r.trackName!.trim()
      const artist = r.artistName!.trim()
      const album = r.collectionName?.trim() || undefined
      const duration = catalogDuration(r.trackTimeMillis, {
        millis: true, previewSource: true, hasPreview: !!r.previewUrl,
      })
      const releaseYear = releaseYearOf(r.releaseDate)
      const explicit = r.trackExplicitness === 'explicit' ? true
        : r.trackExplicitness === 'cleaned' || r.trackExplicitness === 'notExplicit' ? false
        : undefined
      const id = extId(title, artist, { album, duration, releaseYear, explicit })
      rememberPreview(id, r.previewUrl)
      return {
        id, title, artist, album,
        duration,
        // Canonical 600px; Artwork/ArtistAvatar srcset downsizes per
        // tile via hiResArtwork (mzstatic serves any ladder size).
        artwork: (r.artworkUrl100 || '').replace('100x100', '600x600'),
        source: 'itunes' as const,
        previewUrl: r.previewUrl,
        releaseYear,
        explicit,
      }
}

export interface DeezerTrack {
  title?: string
  duration?: number
  release_date?: string
  preview?: string
  explicit_lyrics?: boolean
  artist?: { name?: string }
  album?: { title?: string; cover_big?: string; cover_medium?: string }
}

let jsonpSeq = 0
function deezerJsonp(path: string): Promise<{ data?: DeezerTrack[] }> {
  return new Promise((resolve, reject) => {
    const callback = `__vibeifyCatalog${++jsonpSeq}_${Date.now().toString(36)}`
    const script = document.createElement('script')
    const cleanup = () => {
      delete (window as unknown as Record<string, unknown>)[callback]
      script.remove()
    }
    const timer = setTimeout(() => { cleanup(); reject(new Error('Deezer timed out')) }, 9000)
    ;(window as unknown as Record<string, unknown>)[callback] = (payload: { data?: DeezerTrack[] }) => {
      clearTimeout(timer); cleanup(); resolve(payload || {})
    }
    script.onerror = () => { clearTimeout(timer); cleanup(); reject(new Error('Deezer failed')) }
    script.src = `https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp&callback=${callback}`
    document.head.appendChild(script)
  })
}

/* Deezer is JSONP, so it cannot use the http.ts IndexedDB cache and
 * used to refetch on every Home/artist visit. Same cache-first rule
 * in memory: fresh 30 min, identical in-flight paths share one
 * script, empty answers remembered 60 s. Raw payloads are cached;
 * mapDeezer re-runs per call so preview URLs stay registered. */
const deezerCache = new Map<string, { at: number; data: { data?: DeezerTrack[] } }>()
const deezerInflight = new Map<string, Promise<{ data?: DeezerTrack[] }>>()
function deezerJsonpCached(path: string): Promise<{ data?: DeezerTrack[] }> {
  const hit = deezerCache.get(path)
  if (hit) {
    const freshMs = hit.data.data?.length ? CATALOG_FRESH_MS : CATALOG_EMPTY_MS
    if (Date.now() - hit.at < freshMs) return Promise.resolve(hit.data)
  }
  const flying = deezerInflight.get(path)
  if (flying) return flying
  const run = deezerJsonp(path)
    .then((data) => {
      if (deezerCache.size >= 160 && !deezerCache.has(path)) {
        for (const oldest of [...deezerCache.keys()].slice(0, 40)) deezerCache.delete(oldest)
      }
      deezerCache.set(path, { at: Date.now(), data })
      return data
    })
    .finally(() => deezerInflight.delete(path))
  deezerInflight.set(path, run)
  return run
}

export const mapDeezer = (list: DeezerTrack[] = []): Track[] =>
  list
    .filter((r) => r.title?.trim() && r.artist?.name?.trim())
    .map((r) => {
      const title = r.title!.trim()
      const artist = r.artist!.name!.trim()
      const album = r.album?.title?.trim() || undefined
      const duration = catalogDuration(r.duration, {
        previewSource: true, hasPreview: !!r.preview,
      })
      const releaseYear = releaseYearOf(r.release_date)
      const explicit = typeof r.explicit_lyrics === 'boolean' ? r.explicit_lyrics : undefined
      const id = extId(title, artist, { album, duration, releaseYear, explicit })
      rememberPreview(id, r.preview)
      return {
        id, title, artist, album,
        duration,
        // cover_big is 500px canonical; renderers request 56-500px
        // variants from the same dzcdn URL (see hiResArtwork).
        artwork: r.album?.cover_big || r.album?.cover_medium || '',
        source: 'deezer' as const,
        previewUrl: r.preview,
        releaseYear,
        explicit,
      }
    })

async function deezerSearch(query: string, limit: number, index: number): Promise<Track[]> {
  if (typeof document === 'undefined') return []
  const data = await deezerJsonpCached(`search?q=${encodeURIComponent(query)}&limit=${limit}&index=${index}`)
  return mapDeezer(data.data)
}

/** Deezer global chart — a big fresh pool for Home/trending rows. */
export async function deezerChart(limit = 50): Promise<Track[]> {
  if (typeof document === 'undefined') return []
  try {
    return mapDeezer((await gated(() => deezerJsonpCached(`chart/0/tracks?limit=${limit}`))).data)
  } catch {
    return []
  }
}


interface AudiusTrack { title?: string; duration?: number; release_date?: string; created_at?: string; user?: { name?: string }; artwork?: { '480x480'?: string; '150x150'?: string } }
async function audiusSearch(query: string): Promise<Track[]> {
  const data = (await httpJson(`https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=VIBEIFY`, {
    timeoutMs: 9000, retries: 0, cacheTtlMs: 30*60*1000, staleTtlMs: 24*60*60*1000, swr: true,
    shouldCache: (d: unknown) => Array.isArray((d as {data?: unknown[]})?.data),
  })) as { data?: AudiusTrack[] }
  return (data.data||[]).filter(r=>r.title?.trim()&&r.user?.name?.trim()).slice(0,25).map(r=>{
    const title=r.title!.trim(), artist=r.user!.name!.trim()
    const duration = catalogDuration(r.duration)
    const releaseYear = releaseYearOf(r.release_date || r.created_at)
    return { id: extId(title,artist,{ duration, releaseYear }), title, artist, duration,
      artwork: r.artwork?.['480x480']||r.artwork?.['150x150']||'', source:'audius' as const,
      releaseYear }
  })
}
interface MbRecording { title?: string; length?: number; 'first-release-date'?: string; 'artist-credit'?: {name?:string}[]; releases?: {id?:string; title?:string; date?:string}[] }
async function musicBrainzSearch(query: string): Promise<Track[]> {
  const data = (await httpJson(`https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=25`, {
    timeoutMs: 9000, retries: 0, cacheTtlMs: 60*60*1000, staleTtlMs: 24*60*60*1000, swr: true,
    shouldCache: (d: unknown) => Array.isArray((d as {recordings?: unknown[]})?.recordings),
  })) as { recordings?: MbRecording[] }
  return (data.recordings||[]).filter(r=>r.title?.trim()&&r['artist-credit']?.[0]?.name?.trim()).map(r=>{
    const title=r.title!.trim(), artist=r['artist-credit']![0].name!.trim(), rel=r.releases?.[0]?.id
    const album = r.releases?.[0]?.title?.trim() || undefined
    const duration = catalogDuration(r.length, { millis: true })
    const releaseYear = releaseYearOf(r['first-release-date'] || r.releases?.[0]?.date)
    return { id: extId(title,artist,{ album, duration, releaseYear }), title, artist, album, duration,
      artwork: rel?`https://coverartarchive.org/release/${rel}/front-500`:'', source:'musicbrainz' as const,
      releaseYear }
  })
}

/**
 * Merged external catalog for a query. `page` paginates Deezer by
 * index and widens iTunes; failures of either source are swallowed so
 * the Saavn results always stand on their own.
 */
export async function searchCatalog(
  query: string,
  page = 0,
  signal?: AbortSignal,
): Promise<Track[]> {
  const q = query.trim().slice(0, 120)
  if (!q) return []
  return catalogPoolCache.get(`${q.toLowerCase()}|${page}`, async () => {
    // iTunes + Deezer first (the pools that actually carry this
    // catalog). Audius/MusicBrainz are thin-result fallbacks only:
    // firing Audius on every query added ~1/3 more requests to every
    // Home load (~48 total) for tracks dedupe usually dropped, and its
    // missing artwork showed as placeholder covers.
    const [it, dz] = await Promise.allSettled([
      page === 0 ? gated(() => itunesSearch(q, 30)) : Promise.resolve([] as Track[]),
      gated(() => deezerSearch(q, 30, page * 30)),
    ])
    const main = dedupe([
      ...(it.status === 'fulfilled' ? it.value : []),
      ...(dz.status === 'fulfilled' ? dz.value : []),
    ])
    if (main.length >= 12 || page !== 0) return main
    const extra = await Promise.allSettled([
      gated(() => audiusSearch(q)),
      gated(() => musicBrainzSearch(q)),
    ])
    return dedupe([...main, ...extra.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))])
  }, signal)
}

const normName = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const byArtist = (tracks: Track[], name: string): Track[] => {
  const want = normName(name)
  if (!want) return tracks
  const mine = tracks.filter((t) => t.artist.split(/[,&]/).some((c) => {
    const credit = normName(c)
    return credit === want || credit.includes(want) || want.includes(credit)
  }))
  return mine.length >= 8 ? mine : tracks
}

/**
 * Artist discography pool: many more songs than one search returns.
 * Page 0 merges iTunes (limit 200) + Deezer pages + Audius across
 * query variants; later pages paginate Deezer deeper + widen variants.
 * Only tracks actually credited to the artist are kept.
 */
export async function searchArtistCatalog(name: string, page = 0, signal?: AbortSignal): Promise<Track[]> {
  const q = name.trim().slice(0, 120)
  if (!q) return []
  // Page 0 is six source calls; cache-first (30 min fresh, 6 h SWR)
  // makes repeat artist visits free. The shared load carries no
  // single caller's signal, so one page leaving cannot cancel the
  // pool another surface is waiting on.
  return artistPoolCache.get(`${q.toLowerCase()}|${page}`, async () => {
    const jobs: Promise<Track[]>[] = page === 0
      ? [
          gated(() => itunesSearch(q, 200)),
          gated(() => itunesSearch(`best of ${q}`, 100)),
          gated(() => deezerSearch(`artist:"${q}"`, 100, 0)),
          gated(() => deezerSearch(q, 100, 0)),
          gated(() => deezerSearch(q, 100, 100)),
          gated(() => audiusSearch(q)),
        ]
      : [
          gated(() => deezerSearch(`artist:"${q}"`, 100, page * 100)),
          gated(() => deezerSearch(q, 100, (page + 1) * 100)),
          gated(() => itunesSearch(`${q} ${['hits', 'songs', 'romantic', 'new', 'old'][page % 5]}`, 100)),
        ]
    const settled = await Promise.allSettled(jobs)
    const pool = dedupe(settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])))
    return byArtist(pool, q)
  }, signal)
}
