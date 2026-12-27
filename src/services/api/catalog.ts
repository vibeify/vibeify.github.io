import type { Track } from '../../types'
import { dedupe } from '../../utils/format.ts'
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
const catalogCache = new Map<string, { at: number; data: Track[] }>()
const catalogInflight = new Map<string, Promise<Track[]>>()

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

/** External-catalog id carrying title+artist, so a liked/queued track
 *  still resolves after reload with no registry. Format:
 *  ext1.<b64url title>.<b64url artist> */
export const extId = (title: string, artist: string): string =>
  `ext1.${b64url(title.slice(0, 120))}.${b64url(artist.slice(0, 120))}`
export const isExtId = (id: string): boolean => id.startsWith('ext1.')
export function parseExtId(id: string): { title: string; artist: string } | null {
  const parts = id.split('.')
  if (parts.length !== 3 || parts[0] !== 'ext1') return null
  try {
    const title = unb64url(parts[1])
    const artist = unb64url(parts[2])
    return title ? { title, artist } : null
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

interface ItunesResult {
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
    cacheTtlMs: 30 * 60 * 1000, staleTtlMs: 24 * 60 * 60 * 1000,
    shouldCache: (d: unknown) => Array.isArray((d as { results?: unknown[] })?.results),
  })) as { results?: ItunesResult[] }
  return (data.results || [])
    .filter((r) => r.trackName?.trim() && r.artistName?.trim())
    .map((r) => {
      const title = r.trackName!.trim()
      const artist = r.artistName!.trim()
      const id = extId(title, artist)
      rememberPreview(id, r.previewUrl)
      return {
        id, title, artist,
        duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 0,
        // Canonical 600px; Artwork/ArtistAvatar srcset downsizes per
        // tile via hiResArtwork (mzstatic serves any ladder size).
        artwork: (r.artworkUrl100 || '').replace('100x100', '600x600'),
        source: 'itunes' as const,
        previewUrl: r.previewUrl,
        releaseYear: releaseYearOf(r.releaseDate),
        explicit: r.trackExplicitness === 'explicit' ? true
          : r.trackExplicitness === 'cleaned' || r.trackExplicitness === 'notExplicit' ? false
          : undefined,
      }
    })
}

interface DeezerTrack {
  title?: string
  duration?: number
  release_date?: string
  preview?: string
  explicit_lyrics?: boolean
  artist?: { name?: string }
  album?: { cover_big?: string; cover_medium?: string }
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

const mapDeezer = (list: DeezerTrack[] = []): Track[] =>
  list
    .filter((r) => r.title?.trim() && r.artist?.name?.trim())
    .map((r) => {
      const title = r.title!.trim()
      const artist = r.artist!.name!.trim()
      const id = extId(title, artist)
      rememberPreview(id, r.preview)
      return {
        id, title, artist,
        duration: Number(r.duration) || 0,
        // cover_big is 500px canonical; renderers request 56-500px
        // variants from the same dzcdn URL (see hiResArtwork).
        artwork: r.album?.cover_big || r.album?.cover_medium || '',
        source: 'deezer' as const,
        previewUrl: r.preview,
        releaseYear: releaseYearOf(r.release_date),
        explicit: typeof r.explicit_lyrics === 'boolean' ? r.explicit_lyrics : undefined,
      }
    })

async function deezerSearch(query: string, limit: number, index: number): Promise<Track[]> {
  if (typeof document === 'undefined') return []
  const data = await deezerJsonp(`search?q=${encodeURIComponent(query)}&limit=${limit}&index=${index}`)
  return mapDeezer(data.data)
}

/** Deezer global chart — a big fresh pool for Home/trending rows. */
export async function deezerChart(limit = 50): Promise<Track[]> {
  if (typeof document === 'undefined') return []
  try {
    return mapDeezer((await gated(() => deezerJsonp(`chart/0/tracks?limit=${limit}`))).data)
  } catch {
    return []
  }
}


interface AudiusTrack { title?: string; duration?: number; release_date?: string; created_at?: string; user?: { name?: string }; artwork?: { '480x480'?: string; '150x150'?: string } }
async function audiusSearch(query: string): Promise<Track[]> {
  const data = (await httpJson(`https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=VIBEIFY`, {
    timeoutMs: 9000, retries: 0, cacheTtlMs: 30*60*1000, staleTtlMs: 24*60*60*1000,
    shouldCache: (d: unknown) => Array.isArray((d as {data?: unknown[]})?.data),
  })) as { data?: AudiusTrack[] }
  return (data.data||[]).filter(r=>r.title?.trim()&&r.user?.name?.trim()).slice(0,25).map(r=>{
    const title=r.title!.trim(), artist=r.user!.name!.trim()
    return { id: extId(title,artist), title, artist, duration: Number(r.duration)||0,
      artwork: r.artwork?.['480x480']||r.artwork?.['150x150']||'', source:'audius' as const,
      releaseYear: releaseYearOf(r.release_date || r.created_at) }
  })
}
interface MbRecording { title?: string; length?: number; 'first-release-date'?: string; 'artist-credit'?: {name?:string}[]; releases?: {id?:string; date?:string}[] }
async function musicBrainzSearch(query: string): Promise<Track[]> {
  const data = (await httpJson(`https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=25`, {
    timeoutMs: 9000, retries: 0, cacheTtlMs: 60*60*1000, staleTtlMs: 24*60*60*1000,
    shouldCache: (d: unknown) => Array.isArray((d as {recordings?: unknown[]})?.recordings),
  })) as { recordings?: MbRecording[] }
  return (data.recordings||[]).filter(r=>r.title?.trim()&&r['artist-credit']?.[0]?.name?.trim()).map(r=>{
    const title=r.title!.trim(), artist=r['artist-credit']![0].name!.trim(), rel=r.releases?.[0]?.id
    return { id: extId(title,artist), title, artist, duration: r.length?Math.round(r.length/1000):0,
      artwork: rel?`https://coverartarchive.org/release/${rel}/front-500`:'', source:'musicbrainz' as const,
      releaseYear: releaseYearOf(r['first-release-date'] || r.releases?.[0]?.date) }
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
  const cacheKey = `${q.toLowerCase()}|${page}`
  const hit = catalogCache.get(cacheKey)
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data
  const flying = catalogInflight.get(cacheKey)
  if (flying) {
    // Share across signal/no-signal callers (Home row + reco pool for
    // the same query used to fetch twice). Aborting only ends this
    // caller's wait; the shared fetch keeps serving the others.
    if (!signal) return flying
    return new Promise<Track[]>((resolve, reject) => {
      if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
      const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
      signal.addEventListener('abort', onAbort, { once: true })
      flying.then(
        (v) => { signal.removeEventListener('abort', onAbort); resolve(v) },
        (e) => { signal.removeEventListener('abort', onAbort); reject(e) },
      )
    })
  }
  const run = (async (): Promise<Track[]> => {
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
  let out = main
  if (main.length < 12 && page === 0) {
    const extra = await Promise.allSettled([
      gated(() => audiusSearch(q)),
      gated(() => musicBrainzSearch(q)),
    ])
    out = dedupe([...main, ...extra.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))])
  }
  if (out.length) { if (catalogCache.size > 120) catalogCache.clear(); catalogCache.set(cacheKey, { at: Date.now(), data: out }) }
  return out
  })()
  catalogInflight.set(cacheKey, run)
  run.finally(() => catalogInflight.delete(cacheKey)).catch(() => {})
  if (!signal) return run
  return new Promise<Track[]>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    run.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v) },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e) },
    )
  })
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
  const jobs: Promise<Track[]>[] = page === 0
    ? [
        gated(() => itunesSearch(q, 200, signal), signal),
        gated(() => itunesSearch(`best of ${q}`, 100, signal), signal),
        gated(() => deezerSearch(`artist:"${q}"`, 100, 0), signal),
        gated(() => deezerSearch(q, 100, 0), signal),
        gated(() => deezerSearch(q, 100, 100), signal),
        gated(() => audiusSearch(q), signal),
      ]
    : [
        gated(() => deezerSearch(`artist:"${q}"`, 100, page * 100), signal),
        gated(() => deezerSearch(q, 100, (page + 1) * 100), signal),
        gated(() => itunesSearch(`${q} ${['hits', 'songs', 'romantic', 'new', 'old'][page % 5]}`, 100, signal), signal),
      ]
  const settled = await Promise.allSettled(jobs)
  const pool = dedupe(settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])))
  return byArtist(pool, q)
}
