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
 */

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

const STORAGE_KEY = 'vibeify:artist-images:v1'
const POSITIVE_TTL = 30 * 24 * 60 * 60 * 1000 // 30 days
const NEGATIVE_TTL = 3 * 24 * 60 * 60 * 1000 // 3 days (no exact match)
const ERROR_TTL = 5 * 60 * 1000 // 5 min, memory-only (network failure)
const TIMEOUT_MS = 6000
const MAX_STORED = 300

const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<string | null>>()
let stored: Record<string, CacheEntry> | null = null

/** "Arijit  Singh!" / "arijit singh" / "Beyoncé" compare equal where sensible. */
export const normalizeArtistName = (name: string) =>
  (typeof name === 'string' ? name : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const cleanName = (name: string) => (typeof name === 'string' ? name : '').replace(/\s+/g, ' ').trim()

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

function persist() {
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
  const key = normalizeArtistName(name)
  if (!key) return null
  return readCache(key)?.url
}

const isUsablePicture = (url?: string): url is string =>
  typeof url === 'string' &&
  /^https:\/\//i.test(url) &&
  !url.includes('/artist//') &&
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

// Cap parallel Deezer lookups: a grid of 30 avatars must not fire 30
// JSONP scripts at once (slow networks + API politeness).
let activeLookups = 0
const lookupQueue: (() => void)[] = []
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeLookups >= 4) await new Promise<void>((r) => lookupQueue.push(r))
  activeLookups++
  try {
    return await fn()
  } finally {
    activeLookups--
    lookupQueue.shift()?.()
  }
}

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
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=10`,
      { signal: ctrl.signal, referrerPolicy: 'no-referrer' },
    )
    if (!res.ok) throw new Error(`Deezer ${res.status}`)
    const json = (await res.json()) as { data?: DeezerArtist[] }
    return Array.isArray(json.data) ? json.data : []
  } finally {
    clearTimeout(timer)
  }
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
      let artists: DeezerArtist[]
      try {
        artists = await withSlot(() =>
          typeof document !== 'undefined' ? deezerJsonp(searchName) : deezerFetch(searchName),
        )
      } catch {
        artists = await withSlot(() => deezerFetch(searchName))
      }
      const url = pickPicture(artists, name)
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
