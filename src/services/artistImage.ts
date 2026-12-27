/**
 * Real artist photos via the Deezer public API.
 *
 * The Saavn API only returns song/album artwork, so artist surfaces must
 * never reuse a track poster. Deezer search returns genuine artist photos
 * (picture_xl 1000x1000). Only an exact-name match is accepted — a wrong
 * person's photo is worse than a monogram.
 *
 * Transport note: api.deezer.com sends no Access-Control-Allow-Origin
 * header (verified 2026-12-23), so a browser fetch() is CORS-blocked.
 * Deezer's supported JSONP mode (output=jsonp&callback=…) bypasses that;
 * fetch is kept as a fallback. The image CDN itself serves ACAO: *.
 * Both transports run under the centralized client's per-host rate
 * limit (services/api/http) so a grid of avatars cannot burst.
 */
import { httpJson, withRateLimit } from './api/http'
import { wikipediaArtist } from './api/freeServices'

interface DeezerArtist {
  name?: string
  nb_fan?: number
  picture_xl?: string
  picture_big?: string
  picture_medium?: string
}

interface CacheEntry {
  url: string | null
  /** epoch ms when this entry stops being trusted */
  expires: number
}

// v3: v1/v2 persisted 3-day "no photo" negatives from periods when the
// CSP blocked Deezer JSONP (including a subset deploy where the photo
// code shipped without the CSP allowance), pinning real artists to
// initials. Bumping the key drops those stale negatives so photos
// resolve on next visit once CSP + code ship together.
const STORAGE_KEY = 'vibeify:artist-images:v3'
const POSITIVE_TTL = 30 * 24 * 60 * 60 * 1000 // 30 days
const NEGATIVE_TTL = 3 * 24 * 60 * 60 * 1000 // 3 days (no exact match)
const ERROR_TTL = 5 * 60 * 1000 // 5 min, memory-only (network failure)
const TIMEOUT_MS = 6000
const MAX_STORED = 300

const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<string | null>>()
let stored: Record<string, CacheEntry> | null = null

/** Settings → Clear cache: drop memory + persisted artist-photo cache. */
export function clearArtistImageCache(): void {
  memory.clear()
  stored = {}
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* private mode */ }
}

/** "Arijit  Singh!" / "arijit singh" / "Beyoncé" compare equal where sensible. */
export const normalizeArtistName = (name: string) =>
  (typeof name === 'string' ? name : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const cleanName = (name: string) =>
  (typeof name === 'string' ? name : '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

function loadStored(): Record<string, CacheEntry> {
  if (stored) return stored
  stored = {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, CacheEntry>
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // Drop corrupt entries (wrong types) instead of trusting them.
        stored = Object.fromEntries(
          Object.entries(parsed).filter(
            ([, e]) =>
              e &&
              typeof e === 'object' &&
              (typeof e.url === 'string' || e.url === null) &&
              Number.isFinite(e.expires),
          ),
        )
      }
    }
  } catch {
    stored = {}
  }
  return stored
}

let persistTimer: ReturnType<typeof setTimeout> | null = null
let persistFlushBound = false
/** Coalesce bursts (a Home grid resolving 20 artists at once used to
 *  sort + stringify the whole 300-entry cache per artist). */
function persist() {
  if (persistTimer) return
  if (!persistFlushBound && typeof window !== 'undefined') {
    persistFlushBound = true
    window.addEventListener('pagehide', () => {
      if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; persistNow() }
    })
  }
  persistTimer = setTimeout(() => { persistTimer = null; persistNow() }, 600)
}

function persistNow() {
  try {
    const all = loadStored()
    const now = Date.now()
    const entries = Object.entries(all)
      .filter(([, e]) => e && e.expires > now)
      .sort((a, b) => b[1].expires - a[1].expires)
      .slice(0, MAX_STORED)
    stored = Object.fromEntries(entries)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    /* storage full/blocked — memory cache still works */
  }
}

function readCache(key: string): CacheEntry | undefined {
  const now = Date.now()
  const mem = memory.get(key)
  if (mem && mem.expires > now) return mem
  const disk = loadStored()[key]
  if (disk && disk.expires > now) {
    memory.set(key, disk)
    return disk
  }
  return undefined
}

function writeCache(key: string, url: string | null, ttl: number, toDisk: boolean) {
  const entry: CacheEntry = { url, expires: Date.now() + ttl }
  memory.set(key, entry)
  if (toDisk) {
    loadStored()[key] = entry
    persist()
  }
}

/**
 * Synchronous cache peek for first paint:
 * string = photo URL, null = known no-photo, undefined = not resolved yet.
 */
export function peekArtistImage(name: string): string | null | undefined {
  const key = normalizeArtistName(cleanName(name || ''))
  if (!key) return null
  return readCache(key)?.url
}

const isUsablePicture = (url?: string): url is string =>
  typeof url === 'string' &&
  /^https:\/\//i.test(url) &&
  !url.includes('/artist//') &&
  !/placeholder/i.test(url) &&
  !/\/0{32}\//.test(url)

/** Credit names Deezer files under a different name. Search + match use
 *  the alias; anything not listed still needs an exact-name match, so a
 *  wrong person's photo can never slip in. */
const ARTIST_ALIASES: Record<string, string> = {
  'yo yo honey singh': 'Honey Singh',
  'a r rahman': 'A. R. Rahman',
  'ar rahman': 'A. R. Rahman',
  's p balasubrahmanyam': 'S. P. Balasubrahmanyam',
  'sp balasubrahmanyam': 'S. P. Balasubrahmanyam',
  'mohd rafi': 'Mohammed Rafi',
  'mohammed rafi': 'Mohammed Rafi',
  'kr na': 'Kr$na',
  'emiway': 'Emiway Bantai',
  // Duos/trios Deezer files hyphenated; credits often arrive spaced.
  'vishal shekhar': 'Vishal-Shekhar',
  'sachin jigar': 'Sachin-Jigar',
  'salim sulaiman': 'Salim-Sulaiman',
  'shankar ehsaan loy': 'Shankar-Ehsaan-Loy',
  'ajay atul': 'Ajay-Atul',
  'jatin lalit': 'Jatin-Lalit',
  'anand milind': 'Anand-Milind',
  'pritam chakraborty': 'Pritam',
  'mohammad rafi': 'Mohammed Rafi',
}
export const deezerNameFor = (name: string) =>
  ARTIST_ALIASES[normalizeArtistName(name)] || name

function pickPicture(artists: DeezerArtist[], name: string): string | null {
  const wanted = normalizeArtistName(deezerNameFor(name))
  const exact = artists
    .filter((a) => a.name && normalizeArtistName(a.name) === wanted)
    .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))
  for (const artist of exact) {
    const url = [artist.picture_xl, artist.picture_big, artist.picture_medium].find(
      isUsablePicture,
    )
    if (url) return url
  }
  return null
}

let callbackSeq = 0

// Cap parallel Deezer lookups via the centralized rate limiter: a grid
// of 30 avatars must not fire 30 JSONP scripts at once.
const withSlot = <T,>(fn: () => Promise<T>): Promise<T> => withRateLimit('api.deezer.com', fn)

function deezerJsonp(name: string): Promise<DeezerArtist[]> {
  return new Promise((resolve, reject) => {
    const callback = `__vibeifyDeezer${++callbackSeq}_${Date.now().toString(36)}`
    const script = document.createElement('script')
    const timer = window.setTimeout(() => {
      cleanup()
      reject(new Error('Deezer JSONP timed out'))
    }, TIMEOUT_MS)

    const cleanup = () => {
      window.clearTimeout(timer)
      script.remove()
      delete (window as unknown as Record<string, unknown>)[callback]
    }

    ;(window as unknown as Record<string, unknown>)[callback] = (payload: {
      data?: DeezerArtist[]
    }) => {
      cleanup()
      resolve(Array.isArray(payload?.data) ? payload.data : [])
    }
    script.onerror = () => {
      cleanup()
      reject(new Error('Deezer JSONP failed'))
    }
    script.async = true
    script.src =
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}` +
      `&limit=10&output=jsonp&callback=${callback}`
    document.head.appendChild(script)
  })
}

async function deezerFetch(name: string): Promise<DeezerArtist[]> {
  // Already inside withSlot at the call site; httpJson's own limiter
  // would double-count the slot, so this path relies on that wrapper
  // plus the client's timeout/retry. (JSONP is the primary transport.)
  const json = await httpJson<{ data?: DeezerArtist[] }>(
    `https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=10`,
    { timeoutMs: TIMEOUT_MS, retries: 0, skipRateLimit: true },
  )
  return Array.isArray(json.data) ? json.data : []
}

/**
 * Resolve a real photo URL for an artist, or null when Deezer has no
 * exact-name match / the lookup fails. Never returns song artwork.
 */
export function getArtistImage(rawName: string): Promise<string | null> {
  const name = cleanName(rawName || '')
  const key = normalizeArtistName(name)
  if (!key) return Promise.resolve(null)

  const cached = readCache(key)
  if (cached) return Promise.resolve(cached.url)

  const pending = inflight.get(key)
  if (pending) return pending

  const request = (async () => {
    try {
      const searchName = deezerNameFor(name)
      // Broader fallback queries (punctuation-free, first two words):
      // Deezer search sometimes misses the exact credit spelling, but
      // pickPicture still only accepts an exact-name match, so a wider
      // query can never surface the wrong person's photo. A negative is
      // persisted only after every variant answered with no exact match.
      const variants = [
        searchName,
        searchName.replace(/\./g, ''),
        searchName.split(/\s+/).slice(0, 2).join(' '),
      ].filter((v, i, all) => v && all.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i)
      let url: string | null = null
      let answered = false
      for (const variant of variants) {
        let artists: DeezerArtist[]
        try {
          try {
            artists = await withSlot(() =>
              typeof document !== 'undefined' ? deezerJsonp(variant) : deezerFetch(variant),
            )
          } catch {
            artists = await withSlot(() => deezerFetch(variant))
          }
        } catch {
          continue // transport failure on this variant; try the next
        }
        answered = true
        url = pickPicture(artists, name)
        if (url) break
      }
      if (!answered) throw new Error('Deezer lookup failed')
      if (!url) {
        // Wikipedia photo fallback (no key, exact-title page only):
        // Deezer has no exact match for some regional/classical
        // artists, and a real photo beats a monogram. Still never a
        // song poster. Cached 30 days in the http layer.
        try {
          url = (await wikipediaArtist(name))?.photo ?? null
        } catch {
          url = null
        }
      }
      writeCache(key, url, url ? POSITIVE_TTL : NEGATIVE_TTL, true)
      return url
    } catch {
      // Network/CORS failure: brief memory-only negative so a remount
      // doesn't hammer the API, but nothing is persisted.
      writeCache(key, null, ERROR_TTL, false)
      return null
    } finally {
      inflight.delete(key)
    }
  })()

  inflight.set(key, request)
  return request
}
