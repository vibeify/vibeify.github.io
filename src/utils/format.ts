import type { Album, Artist, Track } from '../types'

/**
 * True for a duration that is really a 30s preview length, not the
 * song. iTunes/Deezer preview-only entries report ~30s as the track
 * duration for full songs (Krishna, 2026-12-27: "Tum Jo Aaye" is 4:46
 * but showed 0:30); that value then also poisoned stream matching —
 * the real 286s candidate scored as a far-duration edit, no match
 * cleared the bar, and the 30s preview itself played. Preview-source
 * durations in this window are treated as UNKNOWN (0), never as the
 * song length. Genuine ~30s interludes from those sources likewise
 * show unknown until playback, when the real stream duration is
 * written back (player loadedmetadata). Audius/MusicBrainz/Saavn
 * durations have no preview and are never rewritten by this rule.
 */
export const isPreviewDuration = (d: unknown): boolean => {
  const n = Number(d)
  return Number.isFinite(n) && n >= 29 && n <= 31
}

export const fmtTime = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return '0:00'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Long totals for queue/playlist headers: "1h 5m", "42m", "3m 20s". */
export const fmtTotal = (s: number) => {
  if (!Number.isFinite(s) || s <= 0) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`
  if (m > 0) return `${m}m`
  return `${Math.floor(s)}s`
}

/**
 * Artwork URL size rewriting, per provider. Tracks store ONE canonical
 * (large) URL; renderers ask for the size they actually display, so a
 * 44px queue thumb no longer downloads the 500-1000px original:
 *   Saavn   c.saavncdn.com/…-150x150.jpg        -> 50/150/250/500 only
 *   iTunes  is1-ssl.mzstatic.com/…/600x600bb.jpg -> any ladder size
 *   Deezer  cdn-images.dzcdn.net/…/500x500-000000-80-0-0.jpg
 *                                               -> 56/250/500/1000 only
 *   Audius  …/480x480.jpg                       -> 150/480/1000
 *   CoverArt coverartarchive.org/…/front-500    -> 250/500/1200
 *   Google  lh3.googleusercontent.com/…=s96-c   -> =s<size>-c
 * Requests snap UP to the provider's next real size (never invent a
 * size the CDN may 404 on); unknown shapes pass through untouched and
 * Artwork still falls back to the original URL on error.
 */
const snapUp = (ladder: number[], size: number) =>
  ladder.find((s) => s >= size) ?? ladder[ladder.length - 1]

interface ArtworkRule {
  ladder: number[]
  test: RegExp
  rewrite: (url: string, size: number) => string
}

const ARTWORK_RULES: ArtworkRule[] = [
  {
    // Deezer covers + artist photos (picture_xl is 1000px: a 40px
    // avatar must not fetch it).
    ladder: [56, 250, 500, 1000],
    test: /dzcdn\.net\/.*\/\d+x\d+(?=-)/i,
    rewrite: (url, size) => url.replace(/\/\d+x\d+(?=-)/, `/${size}x${size}`),
  },
  {
    // iTunes / Apple Music (mzstatic): 100x100bb, 600x600bb, …bf.webp
    ladder: [100, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200],
    test: /mzstatic\.com\/.*\/\d+x\d+[a-z]{2}\.(?:jpe?g|png|webp)/i,
    rewrite: (url, size) =>
      url.replace(/\/\d+x\d+([a-z]{2}\.(?:jpe?g|png|webp))/i, `/${size}x${size}$1`),
  },
  {
    // Saavn: -50x50 / -150x150 / -250x250 / -500x500 suffix.
    ladder: [50, 150, 250, 500],
    test: /-(?:50|150|250|500)x(?:50|150|250|500)\.(?:jpe?g|png|webp)(?:[?#]|$)/i,
    rewrite: (url, size) =>
      url.replace(
        /-(?:50|150|250|500)x(?:50|150|250|500)(\.(?:jpe?g|png|webp))/i,
        `-${size}x${size}$1`,
      ),
  },
  {
    // Cover Art Archive thumbnails.
    ladder: [250, 500, 1200],
    test: /coverartarchive\.org\/.*\/front(?:-\d+)?(?:[?#]|$)/i,
    rewrite: (url, size) => url.replace(/\/front(?:-\d+)?(?=[?#]|$)/i, `/front-${size}`),
  },
  {
    // Google profile / artist photos: =s96-c, =w500-h500-c
    ladder: [64, 96, 128, 192, 256, 384, 512, 768, 1024],
    test: /googleusercontent\.com\/.*=(?:s\d+|w\d+-h\d+)/i,
    rewrite: (url, size) =>
      url
        .replace(/=s\d+/i, `=s${size}`)
        .replace(/=w\d+-h\d+/i, `=w${size}-h${size}`),
  },
  {
    // Audius artwork files: …/150x150.jpg, …/480x480.jpg, …/1000x1000.jpg
    ladder: [150, 480, 1000],
    test: /audius[^/]*\/.*\/\d+x\d+\.(?:jpe?g|png|webp)(?:[?#]|$)/i,
    rewrite: (url, size) =>
      url.replace(/\/\d+x\d+(\.(?:jpe?g|png|webp))/i, `/${size}x${size}$1`),
  },
]

const artworkRuleFor = (url: string) => ARTWORK_RULES.find((r) => r.test.test(url))

/** True when this URL can be resized by its CDN (srcset-able). */
export const isResizableArtwork = (url?: string): boolean =>
  typeof url === 'string' && !!url && !!artworkRuleFor(url)

/**
 * The same artwork at (at least) `size` px, snapped to a size the
 * provider really serves. Non-resizable URLs return unchanged.
 */
export const hiResArtwork = (url?: string, size = 500): string | undefined => {
  if (typeof url !== 'string' || !url) return url
  const rule = artworkRuleFor(url)
  if (!rule) return url
  const wanted = Number.isFinite(size) && size > 0 ? size : 500
  return rule.rewrite(url, snapUp(rule.ladder, wanted))
}

/**
 * Responsive candidates for srcset: each requested width snapped to
 * the provider ladder, de-duplicated by the width actually served
 * (so descriptors never lie). Empty when the URL is not resizable.
 */
export function artworkSrcSet(url: string | undefined, widths: number[]): string | undefined {
  if (!url || !isResizableArtwork(url)) return undefined
  const rule = artworkRuleFor(url)!
  const byWidth = new Map<number, string>()
  for (const w of widths) {
    const served = snapUp(rule.ladder, w)
    if (!byWidth.has(served)) byWidth.set(served, rule.rewrite(url, served))
  }
  if (byWidth.size < 2) return undefined
  return [...byWidth.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([w, u]) => `${u} ${w}w`)
    .join(', ')
}

const asText = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Acronyms that stay uppercase when an all-caps title is title-cased. */
const KEEP_CAPS = new Set(['DJ', 'HD', 'KK', 'AP', 'BTS', 'EDM', 'OST', 'DNA', 'USA', 'UK', 'AC', 'DC', 'II', 'III', 'IV'])

/** Minor words that stay lowercase inside a title ("Shape of You"). */
const MINOR_WORDS = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'in', 'on', 'to', 'for', 'with', 'at', 'by'])

/**
 * Display title: strips the "(From …)" suffix and normalises catalog
 * casing to consistent title case — shouting all-caps ("PERFECT",
 * "TUM HI HO") and all-lowercase ("levitating") both become title
 * case ("Perfect", "Levitating") so a grid reads consistently beside
 * "Shape of You". Mixed-case words and known acronyms are untouched.
 */
export const cleanTitle = (t: string) => {
  const stripped = asText(t)
    .replace(/\s*\(From\s+"[^"]+"\)\s*/gi, '')
    .replace(/\s*\(From\s+[^)]+\)\s*/gi, '')
    .trim()
  let first = true
  return stripped.replace(/[A-Za-z][A-Za-z']*/g, (word) => {
    const isFirst = first
    first = false
    if (KEEP_CAPS.has(word.toUpperCase()) && (word === word.toUpperCase() || word === word.toLowerCase()))
      return word.toUpperCase()
    const lower = word.toLowerCase()
    if (!isFirst && MINOR_WORDS.has(lower) && (word === lower || word === word.toUpperCase()))
      return lower
    if (word === word.toUpperCase() || word === lower)
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    return word
  })
}

/** decodeURIComponent that never throws on malformed % escapes in a URL. */
export const safeDecode = (v: string): string => {
  try { return decodeURIComponent(v) } catch { return v }
}

/**
 * Validate/normalize a track coming from storage, Firebase or the API.
 * Corrupt entries return null instead of crashing renders downstream
 * (title/artist are assumed strings everywhere).
 */
export function sanitizeTrack(v: unknown): Track | null {
  if (!v || typeof v !== 'object') return null
  const t = v as Record<string, unknown>
  const id = typeof t.id === 'string' ? t.id : typeof t.id === 'number' ? String(t.id) : ''
  const title = asText(t.title).trim()
  if (!id || !title) return null
  const duration = Number(t.duration)
  // Artwork must be https: imported/cloud JSON is untrusted, and http
  // images are mixed content on the https site anyway.
  const art = (v: unknown) => {
    const u = asText(v).trim()
    return /^https:\/\//i.test(u) && u.length <= 2048 ? u : ''
  }
  return {
    // External-catalog ids embed title+artist (up to ~340 chars);
    // slicing at 200 corrupted them, so liked/queued long-title
    // tracks could never resolve a stream after reload.
    id: id.slice(0, 512),
    title: title.slice(0, 300),
    artist: (asText(t.artist).trim() || 'Unknown artist').slice(0, 300),
    // Stored iTunes/Deezer tracks saved before the preview-duration
    // fix carry 0:30 for full songs; heal them to unknown on load so
    // liked/queue rows stop showing (and matching against) 30s.
    duration:
      (t.source === 'itunes' || t.source === 'deezer') && isPreviewDuration(duration)
        ? 0
        : Number.isFinite(duration) && duration > 0 && duration < 86400 ? duration : 0,
    artwork: art(t.artwork),
    albumArtwork: art(t.albumArtwork) || undefined,
    primaryArtist: asText(t.primaryArtist).trim().slice(0, 120) || undefined,
    album: asText(t.album).trim().slice(0, 160) || undefined,
    source: t.source === 'saavn' || t.source === 'itunes' || t.source === 'deezer' || t.source === 'audius' || t.source === 'musicbrainz' ? t.source : undefined,
    // Preview URLs are never carried: a 30s preview must never play
    // as the song (Krishna, 2026-12-27: fix it or block it).
    explicit: typeof t.explicit === 'boolean' ? t.explicit : undefined,
    releaseYear:
      Number.isInteger(t.releaseYear) && (t.releaseYear as number) >= 1900 && (t.releaseYear as number) <= 2100
        ? (t.releaseYear as number)
        : undefined,
  }
}

export const sanitizeTracks = (v: unknown): Track[] =>
  // Stored/synced/imported lists also hide preview-only tracks:
  // they must not be visible in Library, playlists or the queue.
  hidePreviewOnly(
    (Array.isArray(v) ? v : [])
      .map(sanitizeTrack)
      .filter((t): t is Track => t !== null),
  )

export const albumTitleOf = (t: Track) => {
  const m = t.title.match(/\(From\s+"([^"]+)"\)/i) || t.title.match(/\(From\s+([^)]+)\)/i)
  return m ? cleanTitle(m[1].trim()) : cleanTitle(t.title)
}

/** "1 song" / "12 songs" — every rendered count goes through here. */
export const countLabel = (n: number, singular: string, plural = `${singular}s`): string =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? singular : plural}`

/** Duo/group names whose "&" is part of ONE artist, never a composite credit. */
const SINGLE_ARTIST_AMPERSAND = new Set([
  'simon & garfunkel', 'earth, wind & fire', 'macklemore & ryan lewis',
  'florence & the machine', 'hall & oates', 'chase & status',
])

/**
 * Split a catalog credit into individual artists: commas, "&",
 * "feat./ft./featuring" and " and " all separate credits, so
 * "Pritam & Arijit Singh" yields the two solo artists instead of one
 * composite pseudo-artist with a monogram placeholder. Track credit
 * lines stay intact — this is for artist rows/links/suggestions.
 */
export function splitArtists(artist: string): string[] {
  const raw = asText(artist).trim()
  if (!raw) return []
  if (SINGLE_ARTIST_AMPERSAND.has(raw.toLowerCase())) return [raw]
  const parts = raw
    .split(/\s*(?:,|&|\bfeat\.?(?=\s|$)|\bft\.?(?=\s|$)|\bfeaturing\b|\band\b)\s*/i)
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter((p) => p.length >= 2)
  const seen = new Set<string>()
  return parts.filter((p) => {
    const key = p.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export const primaryArtist = (artist: string) =>
  splitArtists(artist)[0] || asText(artist).trim() || 'Unknown artist'

export const displayArtist = (artist: string, query = '') => {
  const parts = asText(artist).split(',').map((p) => p.trim()).filter(Boolean)
  if (query) {
    const q = asText(query).toLowerCase()
    let i = parts.findIndex((p) => p.toLowerCase() === q)
    if (i < 0) i = parts.findIndex((p) => p.toLowerCase().includes(q))
    if (i > 0) {
      const [hit] = parts.splice(i, 1)
      parts.unshift(hit)
    }
  }
  // Display casing only (routing/lookup keep the raw credit): an
  // all-caps or lowercase credit reads consistently beside titles.
  return parts.slice(0, 2).map((p) => cleanTitle(p)).join(', ')
}

/** Credit line honouring the artist the track was surfaced for. */
export const creditLine = (t: Track) => displayArtist(t.artist, t.primaryArtist || '')

/** The artist a track link should open: surfaced-for artist, else first credit.
 *  A stored composite primaryArtist ("Pritam & Arijit Singh") resolves to
 *  its first solo artist so links/photos never target the composite. */
export const leadArtist = (t: Track) =>
  (t.primaryArtist ? splitArtists(t.primaryArtist)[0] : undefined) || primaryArtist(t.artist)

/**
 * Prefer full-length tracks in browse rows: short clips (<100s, e.g. 1:10
 * trending versions) are dropped when enough full tracks remain to fill
 * the row, otherwise they trail at the end so the row stays filled.
 */
export function preferFullLength(tracks: Track[], minCount = 12): Track[] {
  const full = tracks.filter((t) => !t.duration || t.duration >= 100)
  if (full.length >= Math.min(minCount, tracks.length)) return full
  const short = tracks.filter((t) => t.duration > 0 && t.duration < 100)
  return [...full, ...short]
}


/**
 * True when a catalog entry is preview-only: iTunes/Deezer reported
 * only the ~30s preview length (mapped to unknown 0, or a raw 29-31s
 * value on a stored copy) and no merged copy supplied the real full
 * duration. Krishna (2026-12-27): such songs must not be VISIBLE at
 * all — not skipped with a toast, simply never listed. A track whose
 * full duration is known from any source is not preview-only and
 * stays; Audius/MusicBrainz/Saavn entries have no preview concept,
 * so an unknown duration there is not hidden.
 */
export const isPreviewOnlyTrack = (t: Track): boolean =>
  (t.source === 'itunes' || t.source === 'deezer') &&
  (!t.duration || isPreviewDuration(t.duration))

/** Listings (Home/search/artist/album/mixes/radio) never show
 *  preview-only tracks. Apply AFTER dedupe/merge so a full-length
 *  copy from another source rescues the song. */
export const hidePreviewOnly = (tracks: Track[]): Track[] =>
  tracks.filter((t) => !isPreviewOnlyTrack(t))

/**
 * Unresolvable registry: catalog songs (iTunes/Deezer artist pools)
 * whose FULL recording does not exist upstream — e.g. Rahat Fateh
 * Ali Khan profile hits (Mann Ki Lagan, Tere Mast Mast Do Nain,
 * Zaroori Tha) that Saavn search simply does not carry. Browsing
 * must stay zero own-API (Krishna quota rule), so availability
 * cannot be probed per listing; instead the first play that proves
 * "Full song unavailable" (every query variant searched, no
 * confident match, no search error) remembers the song here and it
 * disappears from Home/search/artist/album/mixes/queue from then
 * on — preview-only/unplayable songs must not be visible at all.
 * Identity is title + any credited artist (variants of the same
 * song hide together; a same-title song by another artist stays),
 * stored hashed in localStorage, expiring after 30 days so a song
 * the catalog later gains heals back. A successful play clears it.
 * Transient failures (429/network/search error) are NEVER recorded.
 */
export const UNRESOLVABLE_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const UNRESOLVABLE_EVENT = 'vibeify:unresolvable'
const UNRESOLVABLE_KEY = 'vibeify-unresolvable-v1'
const UNRESOLVABLE_SEED_CLEARED_KEY = 'vibeify-unresolvable-seed-cleared-v1'
const UNRESOLVABLE_CAP = 500
const unresolvable = new Map<string, number>()
const clearedSeedKeys = new Set<string>()
let unresolvableLoaded = false
/**
 * Recordings verified absent from the full-song source on
 * 2026-12-27 (exact title+artist searched across every result
 * page; only other-artist/unrelated tracks returned). Seeding
 * them means a brand-new visitor never sees these preview-only
 * songs at all, instead of only after a first failed click —
 * with zero browsing-time API calls. Each seed expires 30 days
 * after verification, and a successful play heals it early on
 * that device, so a recording the catalog later gains returns.
 */
const SEEDED_UNRESOLVABLE: { title: string; artist: string; verifiedAt: number }[] = [
  'Mann Ki Lagan', 'Tere Mast Mast Do Nain', 'Sanson Ki Mala',
  'Habibi', 'Dil To Bachcha Hai', 'Zaroori Tha', 'Dekhte Dekhte',
].map((title) => ({
  title,
  artist: 'Rahat Fateh Ali Khan',
  verifiedAt: Date.UTC(2026, 11, 27),
}))
const hashIdentity = (input: string): string => {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}-${input.length}`
}
const identityKeys = (t: { id?: string; title: string; artist: string }): string[] => {
  const keys: string[] = []
  const title = normTitle(t.title)
  if (title) {
    for (const artist of splitArtists(t.artist)) {
      const a = artist.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()
      if (a) keys.push(hashIdentity(`${title}|${a}`))
    }
  }
  if (t.id) keys.push(hashIdentity(`id|${t.id}`))
  return keys
}
let seededKeys: Map<string, number> | null = null
function seedKeys(): Map<string, number> {
  if (!seededKeys) {
    seededKeys = new Map()
    for (const seed of SEEDED_UNRESOLVABLE) {
      for (const k of identityKeys(seed)) seededKeys.set(k, seed.verifiedAt)
    }
  }
  return seededKeys
}
function loadUnresolvable(now: number): void {
  if (unresolvableLoaded) return
  unresolvableLoaded = true
  try {
    const cleared = localStorage.getItem(UNRESOLVABLE_SEED_CLEARED_KEY)
    if (cleared && cleared.length <= 64 * 1024) {
      for (const k of JSON.parse(cleared) as unknown[]) {
        if (typeof k === 'string') clearedSeedKeys.add(k)
      }
    }
    const raw = localStorage.getItem(UNRESOLVABLE_KEY)
    if (!raw || raw.length > 256 * 1024) return
    const obj = JSON.parse(raw) as Record<string, unknown>
    for (const [k, v] of Object.entries(obj)) {
      const at = Number(v)
      if (Number.isFinite(at) && now - at < UNRESOLVABLE_TTL_MS) unresolvable.set(k, at)
    }
  } catch { /* private mode / corrupt — memory map still works */ }
}
function saveClearedSeedKeys(): void {
  try {
    localStorage.setItem(UNRESOLVABLE_SEED_CLEARED_KEY, JSON.stringify([...clearedSeedKeys]))
  } catch { /* quota — ignore */ }
}
function saveUnresolvable(): void {
  try {
    localStorage.setItem(UNRESOLVABLE_KEY, JSON.stringify(Object.fromEntries(unresolvable)))
  } catch { /* quota — ignore */ }
}
const notifyUnresolvable = () => {
  try { window.dispatchEvent(new Event(UNRESOLVABLE_EVENT)) } catch { /* non-browser */ }
}
export function markUnresolvable(
  t: { id?: string; title: string; artist: string },
  now = Date.now(),
): void {
  loadUnresolvable(now)
  for (const k of identityKeys(t)) unresolvable.set(k, now)
  // Bound: oldest entries fall off first.
  while (unresolvable.size > UNRESOLVABLE_CAP) {
    const oldest = [...unresolvable.entries()].sort((a, b) => a[1] - b[1])[0]
    if (!oldest) break
    unresolvable.delete(oldest[0])
  }
  saveUnresolvable()
  notifyUnresolvable()
}
export function clearUnresolvableTrack(
  t: { id?: string; title: string; artist: string },
): void {
  loadUnresolvable(Date.now())
  let changed = false
  let seedChanged = false
  for (const k of identityKeys(t)) {
    changed = unresolvable.delete(k) || changed
    // A successful play also heals a seeded verdict on this device.
    if (seedKeys().has(k) && !clearedSeedKeys.has(k)) {
      clearedSeedKeys.add(k)
      seedChanged = true
    }
  }
  if (changed) saveUnresolvable()
  if (seedChanged) saveClearedSeedKeys()
  if (changed || seedChanged) notifyUnresolvable()
}
export function clearUnresolvable(): void {
  // Clear-cache resets this device's own verdicts. Seeded verdicts
  // are shipped knowledge, not cache, so they stay hidden until
  // they expire or a successful play heals them.
  unresolvable.clear()
  unresolvableLoaded = true
  try { localStorage.removeItem(UNRESOLVABLE_KEY) } catch { /* ignore */ }
  notifyUnresolvable()
}
export function isUnresolvableTrack(
  t: { id?: string; title: string; artist: string },
  now = Date.now(),
): boolean {
  loadUnresolvable(now)
  let hit = false
  let pruned = false
  for (const k of identityKeys(t)) {
    const at = unresolvable.get(k)
    if (at !== undefined) {
      if (now - at < UNRESOLVABLE_TTL_MS) hit = true
      else { unresolvable.delete(k); pruned = true }
    }
    const seededAt = seedKeys().get(k)
    if (seededAt !== undefined && !clearedSeedKeys.has(k)
      && now - seededAt < UNRESOLVABLE_TTL_MS) hit = true
  }
  if (pruned) saveUnresolvable()
  return hit
}
/** Listings hide preview-only AND known-unresolvable songs. Stored
 *  library/sync lists keep using hidePreviewOnly via sanitizeTracks,
 *  so a liked song is never deleted from the user's library/sync by
 *  a 30-day availability verdict — it only leaves discovery rows. */
export const hideUnplayable = (tracks: Track[]): Track[] =>
  tracks.filter((t) => !isPreviewOnlyTrack(t) && !isUnresolvableTrack(t))

const SUFFIXES = [
  'trending version', 'slowed reverb', 'slowed+reverb', 'slowed and reverb', 'sped up', 'bass boosted',
  'lofi', 'lo-fi', 'remix', 'reprise', 'version', 'cover', 'unplugged', '8d', '8d audio',
  'official audio', 'official video', 'lyrical video', 'lyric video', 'full song', 'full video',
  'with lyrics', 'lyrics', 'lyrical', 'official', 'audio', 'video', 'song', 'hd', '4k', 'cv',
  'male version', 'female version', 'duet version', 'new song', 'latest song',
  // "Pogaru Title Track" vs "Pogaru (Title Track)": the parenthesised
  // copy normalises to just "pogaru", so strip the bare suffix too or
  // both copies slip past dedupe as different songs.
  'title track',
  // Same recording re-uploaded under a variant label: every one of
  // these used to survive as a separate card next to the original.
  'original version', 'movie version', 'film version', 'album version',
  'single version', 'radio edit', 'extended version', 'extended mix',
  'club mix', 'dance mix', 'dj remix', 'jhankar beats', 'jhankar',
  'acoustic version', 'piano version', 'guitar version', 'flute version',
  'instrumental version', 'instrumental', 'karaoke version', 'karaoke',
  'live version', 'live', 'acoustic', 'mashup', 'medley', 'jukebox',
  'non stop', 'nonstop', 'all songs', 'best songs', 'top songs',
  'new version', 'remastered', 'remaster', 'official music video',
  'music video', 'video song', 'audio song', 'mp3 song', 'mp3',
  'whatsapp status', 'status video', 'ringtone', 'female cover',
  'male cover', 'duet', 'reprise version', 'slow version', 'fast version',
]

const normCache = new Map<string,string>()
export const normTitle = (t: string): string => {
  const hit = normCache.get(t); if (hit !== undefined) return hit
  const out = normTitleRaw(t)
  if (normCache.size > 3000) normCache.clear()
  normCache.set(t, out); return out
}
const normTitleRaw = (t: string) => {
  let s = cleanTitle(asText(t)).toLowerCase()
    // Fold Latin diacritics (Beyoncé/Beyonce, Señor/Senor copies).
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\[.*?\]/g, ' ')
    .replace(/\bfeat\.?\b.*$/, ' ')
    .replace(/\b(ft|featuring)\b.*$/, ' ')
    // Keep Unicode letters: Hindi/Devanagari titles used to normalise to
    // '' and slip past every dedupe, repeating all over the screen.
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // Transliteration folding (dedupe key only, never display): the same
  // Hindi/Punjabi song is catalogued as Raataan/Rataan, Phir/Fir,
  // Woh/Voh, Zindagi/Jindagi, Qismat/Kismat by different sources and
  // every spelling used to show as its own card. Collapsing doubled
  // letters + ph/v/z/q variants makes those copies one song again.
  s = s.split(' ').map((w) => /^[a-z0-9]+$/.test(w)
    ? w.replace(/ph/g, 'f').replace(/v/g, 'w').replace(/z/g, 'j')
        .replace(/q/g, 'k').replace(/(.)\1+/g, '$1')
    : w).join(' ')
  let changed = true
  while (changed) {
    changed = false
    for (const suf of SUFFIXES) {
      const folded = suf.replace(/ph/g, 'f').replace(/v/g, 'w').replace(/z/g, 'j')
        .replace(/q/g, 'k').replace(/(.)\1+/g, '$1')
      if (s.endsWith(' ' + folded)) {
        s = s.slice(0, -(folded.length + 1)).trim()
        changed = true
      }
    }
    // "Official Video Tum Hi Ho" style prefixes.
    for (const pre of ['oficial wideo', 'oficial audio', 'oficial', 'ful song', 'new song', 'latest song']) { // folded spellings
      if (s.startsWith(pre + ' ')) { s = s.slice(pre.length + 1).trim(); changed = true }
    }
  }
  return s
}

const artistTokenCache = new Map<string, Set<string>>()
const artistTokens = (a: string) => {
  let v = artistTokenCache.get(a)
  if (!v) { v = new Set(asText(a).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2)); if (artistTokenCache.size>2000) artistTokenCache.clear(); artistTokenCache.set(a,v) }
  return v
}
const titleTokenCache = new Map<string, Set<string>>()
const titleTokens = (t: string) => {
  let v = titleTokenCache.get(t)
  if (!v) { v = new Set(normTitle(t).split(' ').filter(Boolean)); if (titleTokenCache.size>3000) titleTokenCache.clear(); titleTokenCache.set(t,v) }
  return v
}

/**
 * Same-song test used everywhere (screen rows, queue, recommendations):
 * identical normalised title, or near-identical titles (token Jaccard
 * >= 0.8 / one contained in the other) sharing an artist token. This
 * collapses original + remix/lofi/cover/lyrical variants and copies
 * credited to slightly different artist strings.
 */
/** True when two words are equal or one insertion/deletion/substitution apart. */
export const editDist1 = (a: string, b: string): boolean => {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false
  let i = 0, j = 0, edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++edits > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else { i++; j++ }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

export function sameSong(
  a: { title: string; artist: string },
  b: { title: string; artist: string },
): boolean {
  const ta = normTitle(a.title)
  const tb = normTitle(b.title)
  if (!ta || !tb) return false
  if (ta === tb) return true
  const A = [...titleTokens(a.title)]
  const B = [...titleTokens(b.title)]
  const artistShared = (() => {
    const aa = artistTokens(a.artist)
    return [...artistTokens(b.artist)].some((tok) => aa.has(tok))
  })()
  // One-word title + a sequel/variant word ("Pasoori" / "Pasoori Nu",
  // "Heeriye" / "Heeriye Reprise" already suffix-stripped): same card
  // to a listener when the artist matches.
  if (Math.min(A.length, B.length) === 1 && Math.max(A.length, B.length) <= 2) {
    const one = A.length === 1 ? A[0] : B[0]
    const other = A.length === 1 ? B : A
    return artistShared && one.length >= 4 && other.some((w) => editDist1(w, one))
  }
  if (A.length < 2 || B.length < 2) return false
  // Fuzzy token match: one typo/transliteration letter per long word
  // (Kesariya/Kesaria, Chaleya/Chaliya) still counts as the same word.
  const usedB = new Set<number>()
  let inter = 0
  for (const w of A) {
    const at = B.findIndex((x, i) => !usedB.has(i) && editDist1(x, w))
    if (at >= 0) { usedB.add(at); inter++ }
  }
  const jaccard = inter / (A.length + B.length - inter)
  const contained = inter === Math.min(A.length, B.length)
  if (jaccard < 0.75 && !contained) return false
  if (artistShared) return true
  // Copies credited to a label/composer instead of the singer
  // ("Tum Hi Ho - Mithoon" by T-Series vs Arijit Singh) share no artist
  // token; a 3+ word title fully contained in the other is the same
  // song regardless of credit.
  return contained && Math.min(A.length, B.length) >= 3
}

/** Stable identity key for a song (title-led; variants share the key). */
export const songKey = (t: { title: string; artist: string }) =>
  normTitle(t.title) || asText(t.title).toLowerCase().trim()

/**
 * Merge two copies of the same song (cross-source dedupe): keep the
 * better copy's identity, but never lose evidence the other copy
 * carries. The old whole-copy pick could keep an artwork-bearing
 * 0:30 preview-duration copy and discard the copy that knew the real
 * 4:46 — the card then showed 30s for a full song. A full-length
 * duration (>=100s) always beats a short/unknown one; album, year,
 * explicit, artwork and preview gaps are filled from either copy.
 */
const SOURCE_RANK: Record<string, number> = {
  saavn: 5, itunes: 4, deezer: 3, musicbrainz: 2, audius: 1,
}
/**
 * One canonical duration for a song seen from several sources.
 * Sources disagree by a few seconds (intro/outro trimming, rounding)
 * and the same song used to show 4:46 on one row and 4:43 on another
 * depending on which copy survived. Rules:
 *  - preview-length (29-31s) from iTunes/Deezer is not a duration;
 *  - an implausible winner duration (0/preview/<60s) takes the other
 *    copy's full length — that is the 0:30-for-4:46 case;
 *  - copies within 15s are the same recording: the higher-trust
 *    source wins (Saavn > iTunes > Deezer > MusicBrainz > Audius),
 *    so every surface shows the same number;
 *  - copies >15s apart are different edits: keep the winner's own
 *    duration, never attach a different recording's length.
 */
export function canonicalDuration(winner: Track, loser: Track): number {
  const usable = (t: Track) =>
    t.duration > 0 &&
    !((t.source === 'itunes' || t.source === 'deezer') && isPreviewDuration(t.duration))
      ? t.duration
      : 0
  const w = usable(winner)
  const l = usable(loser)
  if (!w) return l
  if (!l) return w
  if (w < 60 && l >= 60) return l
  if (Math.abs(w - l) > 15) return w
  return (SOURCE_RANK[loser.source || ''] || 0) > (SOURCE_RANK[winner.source || ''] || 0) ? l : w
}

export function mergeTrackCopies(a: Track, b: Track): Track {
  const score = (t: Track) =>
    // Saavn-native copy plays directly; external copy must resolve first.
    (t.artwork ? 3 : 0) +
    (t.duration >= 100 ? 2 : 0) + (t.artwork ? 1 : 0) +
    (/\b(cover|karaoke|remix|lofi|slowed|sped up)\b/i.test(t.title) ? -2 : 0)
  const winner = score(b) > score(a) ? b : a
  const loser = winner === a ? b : a
  const duration = canonicalDuration(winner, loser)
  if (
    duration === winner.duration &&
    (winner.album || !loser.album) &&
    (winner.artwork || !loser.artwork) &&
    (winner.releaseYear || !loser.releaseYear) &&
    (typeof winner.explicit === 'boolean' || typeof loser.explicit !== 'boolean')
  ) return winner
  return {
    ...winner,
    duration,
    album: winner.album || loser.album,
    artwork: winner.artwork || loser.artwork,
    albumArtwork: winner.albumArtwork || loser.albumArtwork,
    releaseYear: winner.releaseYear || loser.releaseYear,
    explicit: typeof winner.explicit === 'boolean' ? winner.explicit : loser.explicit,
  }
}

const betterCopy = mergeTrackCopies

// Bucket keys: each title token plus its 4-letter prefix, so a
// one-letter spelling variant (Kesariya/Kesaria) still lands in a
// shared bucket and gets compared instead of slipping through.
const titleBucketKeys = (title: string) => [...titleTokens(title)].flatMap((tok) =>
  tok.length >= 5 ? [tok, `#${tok.slice(0, 4)}`] : [tok])

/** Bucketed same-song index: has()/add() compare only tracks sharing
 *  a title token, instead of scanning the whole claimed list with
 *  fuzzy sameSong per candidate (Home cross-row dedupe). */
export function makeSongIndex(initial: Track[] = []) {
  const list: Track[] = []
  const buckets = new Map<string, Track[]>()
  const add = (t: Track) => {
    list.push(t)
    for (const tok of titleBucketKeys(t.title)) {
      const b = buckets.get(tok) || []
      b.push(t)
      buckets.set(tok, b)
    }
  }
  const has = (t: { title: string; artist: string }) => {
    const cand = new Set<Track>()
    for (const tok of titleBucketKeys(t.title))
      for (const x of buckets.get(tok) || []) cand.add(x)
    for (const x of cand) if (sameSong(x, t)) return true
    return false
  }
  for (const t of initial) add(t)
  return { list, add, has }
}

export function dedupe(tracks: Track[]): Track[] {
  const out: Track[] = []
  const seenIds = new Set<string>()
  // Index by EVERY title token, not just the first: "Arijit Singh -
  // Tum Hi Ho" starts with the artist, so first-token bucketing never
  // compared it with "Tum Hi Ho" in lists over 60 (artist page!) and
  // the same song showed again and again.
  const buckets = new Map<string, number[]>()
  const indexTrack = (t: Track, idx: number) => {
    for (const tok of titleBucketKeys(t.title)) {
      const b = buckets.get(tok) || []
      if (!b.includes(idx)) b.push(idx)
      buckets.set(tok, b)
    }
  }
  for (const t of tracks) {
    if (!t?.title) continue
    if (t.id && seenIds.has(t.id)) continue
    const cand = new Set<number>()
    for (const tok of titleBucketKeys(t.title))
      for (const i of buckets.get(tok) || []) cand.add(i)
    let at = -1
    for (const i of cand) if (sameSong(out[i], t)) { at = i; break }
    if (at >= 0) {
      // Keep the better copy (full-length/original) in the first slot.
      out[at] = betterCopy(out[at], t)
      indexTrack(out[at], at)
      if (t.id) seenIds.add(t.id)
      continue
    }
    const idx = out.length; out.push(t)
    indexTrack(t, idx)
    if (t.id) seenIds.add(t.id)
  }
  return out
}

/** Tracks with every song already shown elsewhere removed (same-song
 *  test, so remix/cover copies of a shown song go too), deduped. */
export function withoutSongs(tracks: Track[], exclude: Track[]): Track[] {
  if (!exclude.length) return dedupe(tracks)
  const idx = makeSongIndex(exclude)
  return dedupe(tracks).filter((t) => !idx.has(t))
}

export function dedupeTitles(tracks: Track[]): Track[] {
  const out: Track[] = []
  const buckets = new Map<string, Track[]>()
  for (const t of tracks) {
    if (!t?.title) continue
    const cand = new Set<Track>()
    for (const tok of titleBucketKeys(t.title))
      for (const o of buckets.get(tok) || []) cand.add(o)
    let dupAt = -1
    for (const o of cand) if (sameSong(o, t)) { dupAt = out.indexOf(o); break }
    if (dupAt >= 0) {
      // Merge, don't just drop: the later copy may carry the real
      // full duration the first (preview-length) copy lacked.
      out[dupAt] = mergeTrackCopies(out[dupAt], t)
      continue
    }
    out.push(t)
    for (const tok of titleBucketKeys(t.title)) {
      const b = buckets.get(tok) || []
      b.push(t)
      buckets.set(tok, b)
    }
  }
  return out
}

const JUNK_VARIANT =
  /\b(cover|karaoke|ringtone|status|whatsapp|slowed|sped up|bass boosted|8d|nightcore|lofi|lo-fi|remix|reverb)\b/i

export function rankTracks(
  tracks: Track[],
  query: string,
  opts?: { artistIntent?: boolean },
): Track[] {
  const q = asText(query).toLowerCase().trim().replace(/\s+/g, ' ')
  if (!q) return tracks
  // Keep short words ("AP Dhillon", "Ed Sheeran", "KK") — dropping them
  // used to make those searches rank on the surname alone. Filler words
  // a user adds ("arijit songs") carry no signal, so they are dropped.
  const FILLER = new Set(['song', 'songs', 'gaana', 'gana', 'music', 'audio', 'video', 'mp3', 'the', 'of', 'best', 'hits', 'hit'])
  const words = q.split(/\s+/).filter((w) => w.length >= 2 && !FILLER.has(w))
  const queryWantsVariant = JUNK_VARIANT.test(q)

  // How often each artist credit appears in THIS result set. There is
  // no popularity field on a Track, so credit frequency is the honest
  // popularity proxy already in the data: searching "arijit" returns a
  // page full of Arijit Singh credits, while an obscure artist who
  // happens to share a name with a mistyped song title ("Kesaria",
  // one track) appears once. Live failure 2026-12-26: "kesaria"
  // ranked "It Is What It Is" by Kesaria first (exact artist match
  // scored 1600) and the intended "Kesariya" ~12th (one-edit title
  // match scored 14). Artist score therefore scales with frequency
  // for one-word queries, and a near-exact whole title scores like
  // the strong intent signal it is.
  const creditFreq = new Map<string, number>()
  for (const t of tracks) {
    const parts = new Set(
      asText(t.artist).split(',').map((p) => p.trim().toLowerCase()).filter(Boolean),
    )
    for (const part of parts) creditFreq.set(part, (creditFreq.get(part) || 0) + 1)
  }
  const freqOf = (part: string) => Math.min(creditFreq.get(part) || 0, 12)

  // Index of the credit that matches the query as an artist, -1 if none.
  // A phrase match ("arijit singh") or, for one-word queries, a word match
  // ("arijit") inside a single credit counts; scattered words don't.
  const artistMatchIndex = (artist: string) => {
    const parts = asText(artist).split(',').map((p) => p.trim().toLowerCase())
    let idx = parts.findIndex((p) => p === q)
    if (idx >= 0) return idx
    idx = parts.findIndex((p) => p.startsWith(q))
    if (idx >= 0) return idx
    idx = parts.findIndex((p) => p.includes(q))
    if (idx >= 0) return idx
    if (words.length > 1) {
      // Every query word inside one credit, e.g. "singh arijit".
      idx = parts.findIndex((p) => words.every((w) => p.includes(w)))
    }
    return idx
  }

  const artistScore = (t: Track): number => {
    const parts = asText(t.artist).split(',').map((p) => p.trim().toLowerCase()).filter(Boolean)
    const ai = artistMatchIndex(t.artist)
    if (ai >= 0) {
      const part = parts[ai] || ''
      // Multi-word phrase ("Arijit Singh") or a caller that knows the
      // query IS an artist (artist page): artist intent is unambiguous
      // and dominates, earlier credit = more primary.
      if (opts?.artistIntent || words.length > 1) {
        const base = part === q ? 1600 : part.startsWith(q) ? 1400 : 1200
        return base - ai * 90
      }
      // One-word query is ambiguous — song title or artist? A frequent
      // credit (real artist intent) scores high; a one-off exact-name
      // credit must not bury a near-exact title match.
      const f = freqOf(part)
      const base =
        part === q ? 330 + f * 42
        : part.startsWith(q) ? 310 + f * 42
        : part.split(/[^a-z0-9]+/).includes(q) ? 250 + f * 34
        : 170 + f * 10
      return base - ai * 55
    }
    // No phrase match: per-word credit hits, best credit per word.
    // A one-letter typo of a frequent artist ("arjit" -> Arijit Singh
    // all over the results) is strong intent; the same typo against a
    // one-off credit is not.
    let total = 0
    for (const w of words) {
      let best = 0
      for (const part of parts) {
        const aWords = part.split(/[^a-z0-9]+/).filter(Boolean)
        if (aWords.includes(w)) best = Math.max(best, 80)
        else if (w.length > 3 && aWords.some((a) => a.startsWith(w)))
          best = Math.max(best, words.length === 1 ? 220 + freqOf(part) * 30 : 50)
        else if (w.length >= 5 && aWords.some((a) => editDist1(a, w)))
          best = Math.max(best, words.length === 1 ? 280 + freqOf(part) * 42 : 95)
      }
      total += best
    }
    return Math.min(total, 950)
  }

  const score = (t: Track) => {
    const title = cleanTitle(asText(t.title)).toLowerCase()
    const titleWords = title.split(/[^a-z0-9]+/).filter(Boolean)
    let s = artistScore(t)
    // Whole-title intent: exact title, or every title word within one
    // edit of the query ("kesaria" -> "Kesariya"). This must outrank
    // an obscure exact-name artist and a longer title that merely
    // starts with the typed word ("Kesaria Balam").
    const fuzzyWholeTitle =
      titleWords.length === words.length &&
      titleWords.length > 0 &&
      titleWords.every((tw, i) => tw === words[i] || editDist1(tw, words[i]))
    if (title === q) s += 780
    else if (fuzzyWholeTitle) s += 700
    else if (title.startsWith(q)) s += 480
    else if (
      words.length === 1 &&
      titleWords[0] &&
      editDist1(titleWords[0], words[0])
    )
      s += 520
    else if (title.includes(q)) s += 260
    // Whole-word title hits beat substring hits ("dil" in "Dil" > "Dildar").
    for (const w of words) {
      if (titleWords.includes(w)) s += 70
      else if (w.length > 3 && titleWords.some((tw) => tw.startsWith(w))) s += 35
      else if (w.length >= 5 && titleWords.some((tw) => editDist1(tw, w))) s += 55
      else if (title.includes(w)) s += 10
    }
    // Prefer the real full-length recording over clips and junk variants
    // (unless the user explicitly searched for that variant).
    if (t.duration > 0 && t.duration < 100) s -= 90
    if (!queryWantsVariant && JUNK_VARIANT.test(title)) s -= 70
    if (t.artwork) s += 5
    return s
  }

  return tracks
    .map((t, i) => ({ t, i, s: score(t) }))
    .sort((x, y) => y.s - x.s || x.i - y.i)
    .map(({ t }) => {
      // Surface the searched artist first in the credit line so the top
      // results visibly credit them instead of truncating them away, and
      // remember them as primaryArtist so the player keeps that ordering
      // even after the track leaves the search context.
      const ai = artistMatchIndex(t.artist)
      if (ai < 0) return t
      const parts = asText(t.artist).split(',').map((p) => p.trim()).filter(Boolean)
      const [hit] = parts.splice(ai, 1)
      return { ...t, artist: [hit, ...parts].join(', '), primaryArtist: hit }
    })
}

/**
 * Fallback query variants for typo-prone / over-specific searches.
 * Used only when the direct search comes back empty or nearly empty, so
 * the common path costs no extra API calls. Variants are conservative:
 * strip filler/punctuation, collapse stretched letters ("arijiit"),
 * drop the last word of a long query, and try the first two words.
 */
export function searchFallbackQueries(query: string): string[] {
  const q = asText(query).trim().replace(/\s+/g, ' ')
  if (!q) return []
  const out: string[] = []
  const add = (v: string) => {
    const t = v.trim().replace(/\s+/g, ' ')
    if (t.length >= 2 && t.toLowerCase() !== q.toLowerCase() && !out.some((x) => x.toLowerCase() === t.toLowerCase()))
      out.push(t)
  }
  const noFiller = q.replace(/\b(song|songs|gaana|gana|music|mp3|audio|video|official|full)\b/gi, ' ')
  add(noFiller)
  add(q.replace(/[^a-zA-Z0-9\s]/g, ' '))
  // Stretched-letter typos: "arijiit singhh" -> "arijit singh". Both
  // collapses are only fallback variants (tried when results are thin),
  // so real double letters in names are never harmed on the main path.
  add(q.replace(/(.)\1{2,}/g, '$1'))
  add(noFiller.replace(/(.)\1+/g, '$1'))
  const words = q.split(/\s+/).filter(Boolean)
  if (words.length >= 3) {
    add(words.slice(0, -1).join(' '))
    add(words.slice(0, 2).join(' '))
  }
  if (words.length >= 2) add(words[0])
  return out.slice(0, 4)
}

export function deriveAlbums(tracks: Track[]): Album[] {
  const map = new Map<string, Album>()
  for (const t of tracks) {
    const title = albumTitleOf(t)
    const key = normTitle(title) || title.toLowerCase()
    const existing = map.get(key)
    if (existing) {
      if (!existing.tracks.some((x) => x.id === t.id || sameSong(x, t))) existing.tracks.push(t)
    } else {
      map.set(key, {
        key,
        title,
        artist: t.primaryArtist || primaryArtist(t.artist),
        artwork: t.artwork,
        tracks: [t],
      })
    }
  }
  return [...map.values()]
}

const NON_ARTIST_CREDIT =
  /^(various artists?|unknown artist|t-?series|zee music( company)?|saregama|tips( music)?|venus|lahari music|aditya music|sony music( india)?|universal music( india)?|warner music( india)?|jio ?saavn|gaana)$/i

export function deriveArtists(tracks: Track[]): Artist[] {
  const map = new Map<string, Artist>()
  for (const t of tracks) {
    for (const name of splitArtists(t.artist).filter((p) => !NON_ARTIST_CREDIT.test(p)).slice(0, 3)) {
      const existing = map.get(name.toLowerCase())
      if (existing) {
        if (!existing.tracks.some((x) => x.id === t.id || sameSong(x, t))) existing.tracks.push(t)
      } else {
        map.set(name.toLowerCase(), { name, tracks: [t] })
      }
    }
  }
  return [...map.values()].sort((a, b) => b.tracks.length - a.tracks.length)
}

export const uid = () =>
  // Crypto-random ids: playlist ids end up in RTDB paths
  // and shareable state, so they must not be Math.random-predictable.
  crypto.randomUUID?.().replace(/-/g, '').slice(0, 20) ??
  Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

export const slugify = (s: string) => asText(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/**
 * Confidence that a catalog candidate is the SAME recording the
 * listener picked (stream resolution). 0 = do not play it.
 *
 * Same-title songs are the dangerous case (Krishna, 2026-12-27: name
 * and lyrics right, a different song playing): title alone used to
 * score 75+ with NO artist/album/duration evidence, because the
 * external id carried only title+artist and duration never reached
 * this function. Now the id carries album/duration/year too, and
 * scoring weighs all of it:
 *   base (sameSong)            45
 *   exact normalised title    +15   (fuzzy/contained +5)
 *   primary artist exact      +20   (any credited artist +15,
 *                                    shared token only +5,
 *                                    NO artist evidence -25)
 *   album exact               +20   (both known, different -12;
 *                                    compilation album neutral)
 *   duration <=2s +15, <=5s +12, <=8s +8, <=15s 0,
 *            <=30s -10, >30s -45
 *   year exact +5, >=2y apart -10, >=5y apart -20
 * Version tags must agree exactly (remix/live/cover/slowed/...):
 * a mismatch is a different recording, score 0. Callers require
 * >= 60 and pick via pickBestMatch — never the first search result.
 */
export interface MatchMeta {
  title: string
  artist: string
  album?: string
  duration?: number
  releaseYear?: number
  explicit?: boolean
}
const VERSION_TAGS = [
  'remix', 'lofi', 'lo-fi', 'slowed', 'reverb', 'sped up', 'sped-up',
  'nightcore', 'karaoke', 'instrumental', 'live', 'cover', 'reprise',
  'acoustic', 'unplugged', 'mashup', 'medley', 'jhankar', 'dj',
  '8d', 'bass boosted', 'piano version', 'guitar version',
  'flute version', 'male version', 'female version',
  // Explicit/clean are different recordings to a listener who picked
  // one: "(Explicit)" must not silently resolve to the clean edit.
  'explicit', 'clean version', 'clean edit',
]
const versionTagsOf = (title: string): Set<string> => {
  // Word-boundary match: substring matching flagged "Alive" as live
  // and "Discovery" as cover.
  const t = ` ${asText(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  return new Set(VERSION_TAGS.filter((tag) => t.includes(` ${tag.replace(/-/g, ' ')} `)))
}
const normNameKey = (s: string): string =>
  asText(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()
/** Album identity: normalised, "(From X)" suffix and "- Single/EP"
 *  packaging labels ignored so "Brahmastra" == "Brahmastra - Single".
 *  A single-packaging album named after the song itself
 *  ('Dekhte Dekhte (From "Batti Gul Meter Chalu") - Single', the
 *  iTunes collection shape) carries its real album in the From
 *  suffix — that is the identity, not the song title. */
const albumKey = (album?: string): string => {
  const raw = asText(album)
  const from = raw.match(/\(From\s+"([^"]+)"/i)?.[1] || raw.match(/\(From\s+([^)]+)\)/i)?.[1]
  return normNameKey(from || raw.replace(/\s*\(From\s+[^)]+\)\s*/gi, ' '))
    .replace(/\b(single|ep|original motion picture soundtrack|soundtrack|ost)\b/g, ' ')
    .replace(/\s+/g, ' ').trim()
}
/** Compilation/packaging albums ("Best of …", "… Hits", "Romantic
 *  Collection") say nothing about which recording a track is: the
 *  same recording legitimately sits on the film album on Saavn and
 *  a compilation on iTunes/Deezer. Treating that as an album
 *  mismatch (-30) sank correct full candidates below the bar on
 *  artist profiles (Rahat Fateh Ali Khan regression, 2026-12-27),
 *  so compilation evidence is neutral, never a penalty. */
const isCompilationAlbum = (key: string): boolean =>
  /\b(best of|greatest hits|hits|collection|compilation|top \d+|all time|evergreen|romantic hits|love hits|sad hits|party hits|bollywood hits|superhit|superhits|gold|classics|essentials|anthology|jukebox)\b/.test(key) ||
  key.startsWith('best ') || key.endsWith(' hits')
export function matchConfidence(want: MatchMeta, candidate: MatchMeta): number {
  if (!sameSong(want, candidate)) return 0
  // Known explicit/clean mismatch = wrong recording, however close the
  // title. Unknown on either side (Saavn candidates) never blocks.
  if (typeof want.explicit === 'boolean' && typeof candidate.explicit === 'boolean' &&
      want.explicit !== candidate.explicit) return 0
  const wantTags = versionTagsOf(want.title)
  const candTags = versionTagsOf(candidate.title)
  for (const tag of wantTags) if (!candTags.has(tag)) return 0
  for (const tag of candTags) if (!wantTags.has(tag)) return 0
  let score = 45
  score += normTitle(want.title) === normTitle(candidate.title) ? 15 : 5
  // Artist evidence: full-name credit beats a shared token ("Singh"
  // alone proves nothing), and no evidence at all is penalised so a
  // same-title song by someone else cannot clear the floor on title
  // + duration alone. Composer-vs-singer credits (want "Mithoon",
  // candidate "Arijit Singh") survive via the album bonus below.
  const wantArtists = splitArtists(want.artist).map(normNameKey).filter(Boolean)
  const candArtists = splitArtists(candidate.artist).map(normNameKey).filter(Boolean)
  if (wantArtists[0] && candArtists[0] === wantArtists[0]) score += 20
  else if (wantArtists.some((a) => candArtists.includes(a))) score += 15
  else {
    const wantTokens = artistTokens(want.artist)
    score += [...artistTokens(candidate.artist)].some((tok) => wantTokens.has(tok)) ? 5 : -25
  }
  const wantAlbum = albumKey(want.album)
  const candAlbum = albumKey(candidate.album)
  if (wantAlbum && candAlbum) {
    if (wantAlbum === candAlbum ||
      (Math.min(wantAlbum.length, candAlbum.length) >= 3 &&
        (wantAlbum.includes(candAlbum) || candAlbum.includes(wantAlbum)))) score += 20
    // Compilation on either side is no evidence either way. A real
    // album mismatch still separates same-title recordings when a
    // right-album candidate exists (exact +20 beats -12), but no
    // longer blocks the only full candidate when title, artist and
    // duration already agree — the same recording is reissued on
    // many albums.
    else if (!isCompilationAlbum(wantAlbum) && !isCompilationAlbum(candAlbum)) score -= 12
  }
  // A preview-length want duration (stored ext2 ids from before the
  // fix embed 30) is no evidence at all: it used to penalise the real
  // full-length candidate by -45 and force preview playback.
  const wantDuration = want.duration && !isPreviewDuration(want.duration) ? want.duration : 0
  if (wantDuration && candidate.duration) {
    const diff = Math.abs(wantDuration - candidate.duration)
    if (diff <= 2) score += 15
    else if (diff <= 5) score += 12
    else if (diff <= 8) score += 8
    // Catalog durations differ by intro/outro trimming and radio
    // edits of the SAME recording; mid-range gaps are weak evidence,
    // not a block. Only a far gap (>30s) marks a different edit —
    // and pickBestMatch still excludes far candidates whenever a
    // close-duration one exists.
    else if (diff <= 15) score += 0
    else if (diff <= 30) score -= 10
    else score -= 45
  }
  if (want.releaseYear && candidate.releaseYear) {
    const dy = Math.abs(want.releaseYear - candidate.releaseYear)
    if (dy === 0) score += 5
    else if (dy >= 5) score -= 20
    else if (dy >= 2) score -= 10
  }
  // No 100 cap: capping tied a compilation-album copy (100) with
  // the right-album copy (115) and duration tiebreak then picked
  // the wrong album. Ranking needs the headroom; >= 60 is the bar.
  return Math.max(0, score)
}

/**
 * Pick the candidate that is the picked recording, or null.
 * Duration is a hard preference, not just points: when any candidate
 * is within 8s of the picked duration, farther edits are excluded
 * however well they score on title/artist — that is exactly how a
 * same-name different recording used to win. With no close-duration
 * candidate, the best scorer >= 60 still plays (catalog durations
 * vary by intro/outro across sources).
 */
export function pickBestMatch<T extends MatchMeta>(want: MatchMeta, candidates: T[]): T | null {
  const scored = candidates
    // A preview-length candidate is never the full song unless the
    // picked track is itself a known ~30s recording (genuine short
    // interlude with a real duration from a non-preview source).
    // Unknown want duration + 30s candidate = clip, blocked.
    .filter((t) => !isPreviewDuration(t.duration) || isPreviewDuration(want.duration))
    .map((t, i) => ({ t, i, score: matchConfidence(want, t) }))
    .filter((x) => x.score >= 60)
  if (!scored.length) return null
  let pool = scored
  const wantDuration = want.duration && !isPreviewDuration(want.duration) ? want.duration : 0
  if (wantDuration) {
    const close = scored.filter(
      (x) => x.t.duration && Math.abs(x.t.duration - wantDuration) <= 8,
    )
    if (close.length) pool = close
  }
  pool.sort((a, b) =>
    b.score - a.score ||
    Math.abs((a.t.duration || 0) - wantDuration) -
      Math.abs((b.t.duration || 0) - wantDuration) ||
    a.i - b.i,
  )
  return pool[0].t
}


/**
 * True when a loaded stream is really a 30s preview/clip, not the
 * picked song: preview-length audio while the track is a known full
 * song (>=60s) or of unknown length. A track whose real duration is
 * itself ~30s (genuine short recording) is allowed.
 */
export const isPreviewStream = (streamDuration: unknown, wantDuration?: number): boolean =>
  isPreviewDuration(streamDuration) && !isPreviewDuration(wantDuration)

/**
 * Search queries for resolving an external catalog track to its full
 * Saavn recording, most-specific first. Extra variants run ONLY when
 * earlier ones found no confident match, so the common play still
 * costs one search call; they exist so a hard-to-match song resolves
 * full instead of falling back to a preview (which no longer exists).
 */
export function streamResolveQueries(meta: MatchMeta): string[] {
  const title = cleanTitle(meta.title).replace(/\s+/g, ' ').trim()
  const bareTitle = title
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(feat\.?|ft\.?|featuring)\b.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const artists = splitArtists(meta.artist)
  const lead = artists[0] || meta.artist
  // Transliteration-folded spelling (Raataan->Ratan, Phir->Fir,
  // Woh->Woh/w, Zindagi->Jindagi): Saavn search sometimes indexes
  // only the other spelling.
  const folded = (v: string) => v.toLowerCase().split(' ').map((w) =>
    /^[a-z0-9]+$/.test(w)
      ? w.replace(/ph/g, 'f').replace(/v/g, 'w').replace(/z/g, 'j')
          .replace(/q/g, 'k').replace(/(.)\1+/g, '$1')
      : w).join(' ')
  // Title+artist FIRST: it is the query Saavn search answers best
  // and usually the only call a play needs. Album-first ordering
  // burned a search on compilation album names ("Best of …") that
  // return junk/no match, then widened through every variant —
  // multiplying API calls per song until gateway rate limits made
  // whole artist profiles toast unavailable. The album variant now
  // runs only as a later disambiguator, and never for compilations.
  const albumForQuery = meta.album && !isCompilationAlbum(albumKey(meta.album))
    ? (meta.album.match(/\(From\s+"([^"]+)"/i)?.[1] || meta.album)
    : ''
  const queries = [
    `${title} ${meta.artist}`,
    ...(lead !== meta.artist ? [`${title} ${lead}`] : []),
    ...(albumForQuery ? [`${title} ${lead} ${albumForQuery}`] : []),
    ...(bareTitle && bareTitle !== title ? [`${bareTitle} ${lead}`] : []),
    `${folded(bareTitle || title)} ${folded(lead)}`,
    bareTitle || title,
  ]
  const seen = new Set<string>()
  return queries.filter((q) => {
    const key = q.trim().toLowerCase().replace(/\s+/g, ' ')
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 6)
}

/**
 * Identity of a cover image ignoring the CDN size variant: the same
 * album poster served at 150px and 500px (or via mzstatic/dzcdn size
 * ladders) is ONE artwork, so exact-URL comparison let identical
 * covers repeat side by side in a row.
 */
export const artworkKey = (url?: string): string => {
  if (!url) return ''
  return url
    .toLowerCase()
    .split(/[?#]/)[0]
    .replace(/\d+x\d+/g, 'wxh')
    .replace(/front-\d+/g, 'front')
    .replace(/=s\d+.*$/, '')
    .replace(/=w\d+-h\d+.*$/, '')
}

/**
 * One cover per card in a row: a track whose artwork already appeared
 * swaps to its own distinct album cover, else renders the neutral
 * placeholder (artwork '') instead of repeating the neighbour's poster.
 * Pass a shared `claimed` set to dedupe across rows on one screen.
 */
export function uniqueArtworkTracks(tracks: Track[], claimed = new Set<string>()): Track[] {
  return tracks.map((t) => {
    const key = artworkKey(t.artwork)
    if (!key) return t
    if (!claimed.has(key)) {
      claimed.add(key)
      return t
    }
    const albumKey = artworkKey(t.albumArtwork)
    if (t.albumArtwork && albumKey && albumKey !== key && !claimed.has(albumKey)) {
      claimed.add(albumKey)
      return { ...t, artwork: t.albumArtwork }
    }
    return { ...t, artwork: '' }
  })
}

/**
 * Fill missing artwork from tracks already on the device (liked,
 * playlists, history itself, stats) — no network, no request storm.
 * Matches by id first, then same-song within the same normalised
 * title bucket. Entries with no local match keep the placeholder.
 */
export function backfillArtwork(tracks: Track[], pools: Track[][]): Track[] {
  const byId = new Map<string, string>()
  const byTitle = new Map<string, Track[]>()
  for (const pool of pools) {
    for (const t of pool) {
      const art = t.artwork || t.albumArtwork
      if (!art) continue
      if (t.id && !byId.has(t.id)) byId.set(t.id, art)
      const key = songKey(t)
      const list = byTitle.get(key) || []
      list.push(t)
      byTitle.set(key, list)
    }
  }
  if (!byId.size && !byTitle.size) return tracks
  return tracks.map((t) => {
    if (t.artwork) return t
    const direct = byId.get(t.id)
    if (direct) return { ...t, artwork: direct }
    const hit = (byTitle.get(songKey(t)) || []).find((c) => sameSong(c, t))
    const art = hit?.artwork || hit?.albumArtwork
    return art ? { ...t, artwork: art } : t
  })
}

/**
 * Freshness order for New Music rows: known recent releases first
 * (newest year first), unknown-year tracks next (the catalog query
 * already asked for new songs), known-old tracks last. Stable within
 * each band so catalog relevance order is preserved.
 */
export function sortByFreshness(tracks: Track[], nowYear = new Date().getFullYear()): Track[] {
  const band = (t: Track) =>
    t.releaseYear == null ? 1 : t.releaseYear >= nowYear - 1 ? 0 : 2
  return tracks
    .map((t, i) => ({ t, i }))
    .sort((a, b) =>
      band(a.t) - band(b.t) ||
      (b.t.releaseYear ?? 0) - (a.t.releaseYear ?? 0) ||
      a.i - b.i,
    )
    .map(({ t }) => t)
}
