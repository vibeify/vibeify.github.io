import type { Album, Artist, Track } from '../types'

export const fmtTime = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return '0:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${String(sec).padStart(2, '0')}`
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
 * Saavn CDN serves the same artwork at 50/150/250/500px via the size
 * suffix ("...-150x150.jpg"). Always ask for 500x500 so cards and the
 * full-screen player stay sharp; Artwork falls back to the original
 * URL if the upgraded one ever 404s.
 */
export const hiResArtwork = (url?: string) =>
  typeof url === 'string' && url
    ? url.replace(/-(?:50|150|250)x(?:50|150|250)(\.(?:jpe?g|png|webp))/i, '-500x500$1')
    : url

const asText = (v: unknown): string => (typeof v === 'string' ? v : '')

export const cleanTitle = (t: string) =>
  asText(t).replace(/\s*\(From\s+"[^"]+"\)\s*/gi, '').replace(/\s*\(From\s+[^)]+\)\s*/gi, '').trim()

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
  return {
    id,
    title,
    artist: asText(t.artist).trim() || 'Unknown artist',
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    artwork: asText(t.artwork),
    albumArtwork: asText(t.albumArtwork) || undefined,
    primaryArtist: asText(t.primaryArtist).trim() || undefined,
  }
}

export const sanitizeTracks = (v: unknown): Track[] =>
  (Array.isArray(v) ? v : [])
    .map(sanitizeTrack)
    .filter((t): t is Track => t !== null)

export const albumTitleOf = (t: Track) => {
  const m = t.title.match(/\(From\s+"([^"]+)"\)/i) || t.title.match(/\(From\s+([^)]+)\)/i)
  return m ? m[1].trim() : cleanTitle(t.title)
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
  return parts.slice(0, 2).join(', ')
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
  'trending version', 'slowed reverb', 'slowed+reverb', 'sped up', 'bass boosted',
  'lofi', 'lo-fi', 'remix', 'reprise', 'version', 'cover', 'unplugged', '8d',
  'official audio', 'official video', 'audio', 'video', 'cv',
]

export const normTitle = (t: string) => {
  let s = cleanTitle(asText(t)).toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\[.*?\]/g, ' ')
    .replace(/\bfeat\.?\b.*$/, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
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

const artistTokens = (a: string) =>
  new Set(asText(a).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2))

export function dedupe(tracks: Track[]): Track[] {
  const out: Track[] = []
  const seen: { title: string; tokens: Set<string> }[] = []
  for (const t of tracks) {
    const title = normTitle(t.title)
    const tokens = artistTokens(t.artist)
    const dup = seen.some(
      (s) => s.title === title && [...tokens].some((tok) => s.tokens.has(tok)),
    )
    if (!dup) {
      out.push(t)
      seen.push({ title, tokens })
    }
  }
  return out
}

export function dedupeTitles(tracks: Track[]): Track[] {
  const seen = new Set<string>()
  return tracks.filter((t) => {
    const k = normTitle(t.title)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function rankTracks(tracks: Track[], query: string): Track[] {
  const q = asText(query).toLowerCase().trim().replace(/\s+/g, ' ')
  if (!q) return tracks
  const words = q.split(/\s+/).filter((w) => w.length > 2)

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
      // Partial artist-word hits still beat unrelated tracks.
      const a = asText(t.artist).toLowerCase()
      for (const w of words) if (a.includes(w)) s += 60
    }
    if (title === q) s += 500
    else if (title.startsWith(q)) s += 300
    else if (title.includes(q)) s += 150
    for (const w of words) if (title.includes(w)) s += 25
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

export function deriveArtists(tracks: Track[]): Artist[] {
  const map = new Map<string, Artist>()
  for (const t of tracks) {
    for (const name of asText(t.artist).split(',').map((p) => p.trim()).filter(Boolean).slice(0, 2)) {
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
