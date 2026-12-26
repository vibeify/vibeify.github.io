import type { Album, Artist, Track } from '../types'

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
    id: id.slice(0, 200),
    title: title.slice(0, 300),
    artist: (asText(t.artist).trim() || 'Unknown artist').slice(0, 300),
    duration: Number.isFinite(duration) && duration > 0 && duration < 86400 ? duration : 0,
    artwork: art(t.artwork),
    albumArtwork: art(t.albumArtwork) || undefined,
    primaryArtist: asText(t.primaryArtist).trim().slice(0, 120) || undefined,
    source: t.source === 'itunes' || t.source === 'deezer' ? t.source : undefined,
    previewUrl: art(t.previewUrl) || undefined,
  }
}

export const sanitizeTracks = (v: unknown): Track[] =>
  (Array.isArray(v) ? v : [])
    .map(sanitizeTrack)
    .filter((t): t is Track => t !== null)

export const albumTitleOf = (t: Track) => {
  const m = t.title.match(/\(From\s+"([^"]+)"\)/i) || t.title.match(/\(From\s+([^)]+)\)/i)
  return m ? cleanTitle(m[1].trim()) : cleanTitle(t.title)
}

export const primaryArtist = (artist: string) => asText(artist).split(',')[0]?.trim() || asText(artist) || 'Unknown artist'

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

/** The artist a track link should open: surfaced-for artist, else first credit. */
export const leadArtist = (t: Track) => t.primaryArtist || primaryArtist(t.artist)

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
  let changed = true
  while (changed) {
    changed = false
    for (const suf of SUFFIXES) {
      if (s.endsWith(' ' + suf)) {
        s = s.slice(0, -(suf.length + 1)).trim()
        changed = true
      }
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
export function sameSong(
  a: { title: string; artist: string },
  b: { title: string; artist: string },
): boolean {
  const ta = normTitle(a.title)
  const tb = normTitle(b.title)
  if (!ta || !tb) return false
  if (ta === tb) return true
  const A = titleTokens(a.title)
  const B = titleTokens(b.title)
  if (A.size < 2 || B.size < 2) return false
  const inter = [...A].filter((w) => B.has(w)).length
  const jaccard = inter / (A.size + B.size - inter)
  const contained = inter === Math.min(A.size, B.size)
  if (jaccard < 0.8 && !contained) return false
  const aa = artistTokens(a.artist)
  return [...artistTokens(b.artist)].some((tok) => aa.has(tok))
}

/** Stable identity key for a song (title-led; variants share the key). */
export const songKey = (t: { title: string; artist: string }) =>
  normTitle(t.title) || asText(t.title).toLowerCase().trim()

const betterCopy = (a: Track, b: Track): Track => {
  const score = (t: Track) =>
    // Saavn-native copy plays directly; external copy must resolve first.
    (t.artwork ? 3 : 0) +
    (t.duration >= 100 ? 2 : 0) + (t.artwork ? 1 : 0) +
    (/\b(cover|karaoke|remix|lofi|slowed|sped up)\b/i.test(t.title) ? -2 : 0)
  return score(b) > score(a) ? b : a
}

export function dedupe(tracks: Track[]): Track[] {
  const out: Track[] = []
  const seenIds = new Set<string>()
  const buckets = new Map<string, number[]>()
  for (const t of tracks) {
    if (!t?.title) continue
    if (t.id && seenIds.has(t.id)) continue
    const first = normTitle(t.title).split(' ')[0] || ''
    const cand = buckets.get(first) || []
    let at = -1
    for (const i of cand) if (sameSong(out[i], t)) { at = i; break }
    if (at < 0 && first) {
      // contained-title variants may start differently; only scan when small
      if (out.length < 60) at = out.findIndex((o) => sameSong(o, t))
    }
    if (at >= 0) {
      // Keep the better copy (full-length/original) in the first slot.
      out[at] = betterCopy(out[at], t)
      if (t.id) seenIds.add(t.id)
      continue
    }
    const idx = out.length; out.push(t)
    if (first) { const b = buckets.get(first) || []; b.push(idx); buckets.set(first, b) }
    if (t.id) seenIds.add(t.id)
  }
  return out
}

/** Tracks with every song already shown elsewhere removed (same-song
 *  test, so remix/cover copies of a shown song go too), deduped. */
export function withoutSongs(tracks: Track[], exclude: Track[]): Track[] {
  if (!exclude.length) return dedupe(tracks)
  return dedupe(tracks).filter((t) => !exclude.some((x) => sameSong(x, t)))
}

export function dedupeTitles(tracks: Track[]): Track[] {
  const out: Track[] = []
  for (const t of tracks) {
    if (!t?.title || out.some((o) => sameSong(o, t))) continue
    out.push(t)
  }
  return out
}

const JUNK_VARIANT =
  /\b(cover|karaoke|ringtone|status|whatsapp|slowed|sped up|bass boosted|8d|nightcore|lofi|lo-fi|remix|reverb)\b/i

export function rankTracks(tracks: Track[], query: string): Track[] {
  const q = asText(query).toLowerCase().trim().replace(/\s+/g, ' ')
  if (!q) return tracks
  // Keep short words ("AP Dhillon", "Ed Sheeran", "KK") — dropping them
  // used to make those searches rank on the surname alone. Filler words
  // a user adds ("arijit songs") carry no signal, so they are dropped.
  const FILLER = new Set(['song', 'songs', 'gaana', 'gana', 'music', 'audio', 'video', 'mp3', 'the', 'of', 'best', 'hits', 'hit'])
  const words = q.split(/\s+/).filter((w) => w.length >= 2 && !FILLER.has(w))
  const queryWantsVariant = JUNK_VARIANT.test(q)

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

  const score = (t: Track) => {
    const title = cleanTitle(asText(t.title)).toLowerCase()
    const titleWords = title.split(/[^a-z0-9]+/).filter(Boolean)
    let s = 0
    const ai = artistMatchIndex(t.artist)
    if (ai >= 0) {
      // Artist match dominates everything; earlier credit = more primary.
      // "Arijit Singh, Mithoon" must outrank "Sachin-Jigar, Ed Sheeran,
      // Arijit Singh, …" for the query "arijit".
      s += 1000 + Math.max(0, 400 - ai * 120)
      const part = asText(t.artist).split(',')[ai]?.trim().toLowerCase() || ''
      if (part === q) s += 200
      else if (part.startsWith(q)) s += 120
    } else {
      // Partial artist-word hits still beat unrelated tracks. Token-based
      // so "dil" does not match inside an unrelated longer name.
      const aWords = asText(t.artist).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
      for (const w of words) {
        if (aWords.includes(w)) s += 60
        else if (w.length > 3 && aWords.some((a) => a.startsWith(w))) s += 35
      }
    }
    if (title === q) s += 500
    else if (title.startsWith(q)) s += 300
    else if (title.includes(q)) s += 150
    // Whole-word title hits beat substring hits ("dil" in "Dil" > "Dildar").
    for (const w of words) {
      if (titleWords.includes(w)) s += 40
      else if (w.length > 3 && titleWords.some((tw) => tw.startsWith(w))) s += 18
      else if (title.includes(w)) s += 8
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
    const key = title.toLowerCase()
    const existing = map.get(key)
    if (existing) {
      if (!existing.tracks.some((x) => x.id === t.id)) existing.tracks.push(t)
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
    for (const name of asText(t.artist).split(',').map((p) => p.trim()).filter((p) => p && !NON_ARTIST_CREDIT.test(p)).slice(0, 3)) {
      const existing = map.get(name.toLowerCase())
      if (existing) {
        if (!existing.tracks.some((x) => x.id === t.id)) existing.tracks.push(t)
      } else {
        map.set(name.toLowerCase(), { name, tracks: [t] })
      }
    }
  }
  return [...map.values()].sort((a, b) => b.tracks.length - a.tracks.length)
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

export const slugify = (s: string) => asText(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
