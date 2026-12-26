import type { Track } from '../types'
import { albumTitleOf, cleanTitle, leadArtist, normTitle } from '../utils/format.ts'
import { httpJson } from './api/http.ts'

/**
 * Lyrics via LRCLIB (verified 2026-12-23, CORS `access-control-allow-origin: *`):
 *   GET https://lrclib.net/api/search?track_name=&artist_name=
 *   GET https://lrclib.net/api/search?q=   (broader fallback)
 * Search-first on purpose: /api/search always answers 200 (empty array
 * when nothing matches), while /api/get 404s for missing lyrics and
 * spams the console with failed-resource errors. Search records carry
 * the full synced/plain lyrics, matched by title/artist/duration.
 * Fallback: lyrics.ovh direct + suggest-search (free, no key, plain only)
 * after LRCLIB misses. Genius/Musixmatch/AZLyrics need keys or scraping
 * (CORS/ToS) so they are deliberately not used.
 * Negative results are cached for the session — no repeat lookups.
 */
export interface LyricLine {
  time: number
  text: string
}
export interface Lyrics {
  synced: LyricLine[] | null
  plain: string | null
  instrumental: boolean
  /** Which free service supplied these lyrics (for the credit line). */
  source?: 'LRCLIB' | 'lyrics.ovh'
}

interface LrclibRecord {
  trackName?: string
  artistName?: string
  duration?: number
  instrumental?: boolean
  plainLyrics?: string | null
  syncedLyrics?: string | null
}

const cache = new Map<string, Lyrics | null>()

/** Settings → Clear cache: drop the in-memory lyrics cache. */
export function clearLyricsCache(): void {
  cache.clear()
}
const inflight = new Map<string, Promise<Lyrics | null>>()

/** Strip decorations LRCLIB won't know: "(From …)", brackets, version tags. */
export function lyricsTitle(title: string): string {
  return cleanTitle(title)
    .replace(/\(.*?\)/g, ' ')
    .replace(/\[.*?\]/g, ' ')
    .replace(/\bfeat\.?\b.*$/i, ' ')
    .replace(/\b(trending version|slowed reverb|sped up|bass boosted|lofi|lo-fi|remix|reprise|cover|unplugged|8d|official audio|official video)\b/gi, ' ')
    // "Song Name - Remix / From Movie / Single" style suffixes.
    .replace(/\s+[-–|]\s+.*$/, '')
    .replace(/\s*[-–|]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Title variants worth trying, best first, deduplicated. */
function titleVariants(track: Track): string[] {
  const out: string[] = []
  const add = (v: string) => {
    const t = v.replace(/\s+/g, ' ').trim()
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t)
  }
  add(lyricsTitle(track.title))
  add(cleanTitle(track.title).replace(/\(.*?\)/g, ' ').replace(/\[.*?\]/g, ' '))
  // First segment before a dash ("Tum Hi Ho - Aashiqui 2" -> "Tum Hi Ho").
  add(cleanTitle(track.title).split(/\s+[-–|]\s+/)[0])
  return out.slice(0, 3)
}

/** Artist variants: lead credit, then other credits (composer-led rows
 *  often hide the singer LRCLIB knows), capped to keep lookups bounded. */
function artistVariants(track: Track): string[] {
  const credits = track.artist.split(',').map((c) => c.trim()).filter(Boolean)
  const ordered = [leadArtist(track), ...credits]
  const out: string[] = []
  for (const c of ordered) {
    if (c && c !== 'Unknown artist' && !out.some((x) => x.toLowerCase() === c.toLowerCase()))
      out.push(c)
  }
  return out.slice(0, 3)
}

export function parseSynced(raw: string): LyricLine[] {
  const lines: LyricLine[] = []
  if (typeof raw !== 'string') return lines
  for (const row of raw.split('\n')) {
    const stamps = [...row.matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)]
    if (!stamps.length) continue
    // Strip line stamps, [offset:…]/metadata tags and enhanced-LRC
    // word tags (<mm:ss.xx>) so none of them render as lyric text.
    const rawText = row
      .replace(/\[[^\]]*\]/g, '')
      .replace(/<\d+:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
      .trim()
    // Providers mark instrumental gaps with a dots-only line ("•••").
    // Keep the timed gap but render it as a quiet blank, never dots.
    const text = /^[•·.…♪♫\s-]+$/.test(rawText) ? '' : rawText
    for (const m of stamps) {
      const frac = m[3] ? Number(`0.${m[3]}`) : 0
      lines.push({ time: Number(m[1]) * 60 + Number(m[2]) + frac, text })
    }
  }
  return dedupeLyricLines(lines.sort((a, b) => a.time - b.time))
}

/**
 * Drop consecutive repeats of the same line at the same timestamp —
 * LRCLIB records sometimes carry the first line twice (a plain copy
 * plus the synced copy), which rendered as a duplicated opening line.
 * A genuine repeat later in the song (different timestamp) is kept.
 */
export function dedupeLyricLines(lines: LyricLine[]): LyricLine[] {
  const out: LyricLine[] = []
  for (const line of lines) {
    const prev = out[out.length - 1]
    if (
      prev &&
      Math.abs(prev.time - line.time) < 0.01 &&
      prev.text.trim().toLowerCase() === line.text.trim().toLowerCase()
    ) continue
    out.push(line)
  }
  return out
}

const toLyrics = (r: LrclibRecord | null | undefined): Lyrics | null => {
  if (!r) return null
  if (r.instrumental) return { synced: null, plain: null, instrumental: true, source: 'LRCLIB' }
  const synced = typeof r.syncedLyrics === 'string' ? parseSynced(r.syncedLyrics) : null
  const plain = typeof r.plainLyrics === 'string' && r.plainLyrics.trim() ? r.plainLyrics.trim() : null
  if (!synced?.length && !plain) return null
  return { synced: synced?.length ? synced : null, plain, instrumental: false, source: 'LRCLIB' }
}

async function fetchJson(url: string, timeoutMs = 4500, lrclib = true): Promise<unknown> {
  // Centralized client: rate limit + timeout + one bounded retry.
  // Positive results persist in the IndexedDB TTL cache (7 days fresh,
  // 30 days stale-if-error) so lyrics survive reloads and offline;
  // misses/empty lists are never persisted, so new lyrics can appear.
  return httpJson(url, {
    timeoutMs,
    retries: 1,
    allow404: true,
    headers: lrclib ? { 'Lrclib-Client': 'VIBEIFY' } : undefined,
    cacheTtlMs: 7 * 24 * 60 * 60 * 1000,
    staleTtlMs: 30 * 24 * 60 * 60 * 1000,
    shouldCache: (d: unknown) => {
      if (Array.isArray(d)) return d.length > 0
      if (!d || typeof d !== 'object') return false
      const r = d as Record<string, unknown>
      return Boolean(r.syncedLyrics || r.plainLyrics || r.lyrics || (Array.isArray(r.data) && r.data.length))
    },
  })
}

/** Pick the trustworthy record: exact title first, artist overlap, closest duration, synced preferred. */
function bestMatch(
  results: LrclibRecord[] | null,
  title: string,
  artist: string,
  duration: number | undefined,
): Lyrics | null {
  if (!Array.isArray(results) || !results.length) return null
  const want = normTitle(title)
  const artistWords = new Set(
    artist.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2),
  )
  const scored = results
    .map((r) => {
      const nameOk = !!want && normTitle(r.trackName || '') === want
      const rWords = (r.artistName || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
      const shared = rWords.filter((w) => artistWords.has(w)).length
      const artistOk = shared >= 1
      const durDiff = duration && r.duration ? Math.abs(r.duration - duration) : 999
      const syncedBonus = r.syncedLyrics ? 0 : 40
      return {
        r, nameOk, artistOk, durDiff,
        score: (nameOk ? 0 : 1000) + (artistOk ? 0 : 500) + Math.min(durDiff, 120) + syncedBonus,
      }
    })
    .sort((a, b) => a.score - b.score)
  for (const { r, nameOk, artistOk, durDiff } of scored.slice(0, 4)) {
    // Trust rules — wrong lyrics are worse than none:
    //  exact title + (artist overlap OR duration within 5s), or
    //  exact title + synced/plain present when we have no duration to check.
    // A different title is never accepted, however close the duration is.
    if (!nameOk) continue
    if (artistOk && durDiff <= 45) { const hit = toLyrics(r); if (hit) return hit }
    if (!artistOk && durDiff <= 5) { const hit = toLyrics(r); if (hit) return hit }
    if (artistOk && durDiff === 999) { const hit = toLyrics(r); if (hit) return hit }
  }
  // Plain-only fallback: exact title + artist, any duration (live/remix
  // lengths differ, but the words are the same song's).
  for (const { r, nameOk, artistOk } of scored) {
    if (!nameOk || !artistOk) continue
    if (typeof r.plainLyrics === 'string' && r.plainLyrics.trim())
      return { synced: null, plain: r.plainLyrics.trim(), instrumental: false, source: 'LRCLIB' }
  }
  return null
}

interface FetchOutcome {
  lyrics: Lyrics | null
  /** true when every request failed (network) — not a known miss. */
  failed: boolean
}

/** lyrics.ovh — free, no key, plain lyrics only. Last-resort fallback
 *  after every LRCLIB variant misses, so synced always wins. */
async function fetchLyricsOvh(titles: string[], artists: string[]): Promise<{ lyrics: Lyrics | null; ok: boolean }> {
  let ok = false
  for (const artist of artists.slice(0, 2)) {
    for (const title of titles.slice(0, 2)) {
      try {
        const data = (await fetchJson(
          `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
          4500, false,
        )) as { lyrics?: string } | null
        ok = true
        const plain = typeof data?.lyrics === 'string' ? data.lyrics.trim() : ''
        // Guard against error strings / junk stubs masquerading as lyrics.
        if (plain.length >= 40 && !/^no lyrics/i.test(plain))
          return { lyrics: { synced: null, plain, instrumental: false, source: 'lyrics.ovh' }, ok }
      } catch { /* try next variant */ }
    }
  }
  // Suggest search: resolve the catalogue's exact artist/title spelling,
  // then fetch plain lyrics for the best title match.
  try {
    const q = `${titles[0]} ${artists[0] ?? ''}`.trim()
    const data = (await fetchJson(
      `https://api.lyrics.ovh/suggest/${encodeURIComponent(q)}`, 4500, false,
    )) as { data?: { title?: string; artist?: { name?: string } }[] } | null
    ok = true
    const want = normTitle(titles[0])
    const hit = (data?.data ?? []).find(
      (d) => d.title && d.artist?.name && normTitle(d.title) === want,
    )
    if (hit?.artist?.name && hit.title) {
      const got = (await fetchJson(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(hit.artist.name)}/${encodeURIComponent(hit.title)}`,
        4500, false,
      )) as { lyrics?: string } | null
      const plain = typeof got?.lyrics === 'string' ? got.lyrics.trim() : ''
      if (plain.length >= 40 && !/^no lyrics/i.test(plain))
        return { lyrics: { synced: null, plain, instrumental: false, source: 'lyrics.ovh' }, ok }
    }
  } catch { /* no suggest hit */ }
  return { lyrics: null, ok }
}

async function fetchLyrics(track: Track): Promise<FetchOutcome> {
  const titles = titleVariants(track)
  const artists = artistVariants(track)
  if (!titles.length) return { lyrics: null, failed: false }
  const album = albumTitleOf(track)
  let anySuccess = false
  const attempt = async (url: string, title: string, artist: string) => {
    try {
      const results = (await fetchJson(url)) as LrclibRecord[] | null
      anySuccess = true
      return bestMatch(results, title, artist, track.duration)
    } catch {
      return null
    }
  }
  // Attempts run in parallel stages (priority order kept when picking
  // the hit) — sequential variants could stack ~15 x 7s timeouts and
  // leave the panel on "Finding lyrics" for over a minute.
  const firstHit = async (jobs: Promise<Lyrics | null>[]) => {
    for (const hit of await Promise.all(jobs)) if (hit) return hit
    return null
  }

  // Stage 1: exact-signature lookup + structured title x artist search.
  const stage1: Promise<Lyrics | null>[] = []
  if (track.duration && artists.length) {
    stage1.push((async () => {
      try {
        const rec = (await fetchJson(
          `https://lrclib.net/api/get-cached?track_name=${encodeURIComponent(titles[0])}&artist_name=${encodeURIComponent(artists[0])}&album_name=${encodeURIComponent(album || '')}&duration=${Math.round(track.duration!)}`,
        )) as LrclibRecord | null
        anySuccess = true
        return rec && normTitle(rec.trackName || '') === normTitle(titles[0]) ? toLyrics(rec) : null
      } catch { return null }
    })())
  }
  for (const artist of artists) {
    stage1.push(attempt(
      `https://lrclib.net/api/search?track_name=${encodeURIComponent(titles[0])}&artist_name=${encodeURIComponent(artist)}`,
      titles[0], artist,
    ))
  }
  const hit1 = await firstHit(stage1)
  if (hit1) return { lyrics: hit1, failed: false }

  // Stage 2: title variants + album-scoped + broader free-text/title-only.
  const stage2: Promise<Lyrics | null>[] = []
  for (const title of titles.slice(1)) {
    stage2.push(attempt(
      `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artists[0] || '')}`,
      title, artists[0] || '',
    ))
  }
  if (album && normTitle(album) !== normTitle(titles[0])) {
    stage2.push(attempt(
      `https://lrclib.net/api/search?track_name=${encodeURIComponent(titles[0])}&album_name=${encodeURIComponent(album)}`,
      titles[0], artists[0] || '',
    ))
  }
  for (const q of [...artists.slice(0, 2).map((a) => `${titles[0]} ${a}`), titles[0]]) {
    stage2.push(attempt(
      `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`,
      titles[0], artists[0] || '',
    ))
  }
  const hit2 = await firstHit(stage2)
  if (hit2) return { lyrics: hit2, failed: false }

  // Stage 3: lyrics.ovh plain fallback (free, no key).
  if (artists.length) {
    const ovh = await fetchLyricsOvh(titles, artists)
    if (ovh.lyrics) return { lyrics: ovh.lyrics, failed: false }
    if (ovh.ok) anySuccess = true
  }
  return { lyrics: null, failed: !anySuccess }
}

const lyricsKey = (track: Track) =>
  `${normTitle(track.title)}|${leadArtist(track).toLowerCase()}`

/**
 * Synchronous cache peek: lyrics (or null = known-none) if already fetched,
 * undefined if not fetched yet. Lets the panel render instantly, no skeleton.
 */
export function peekLyrics(track: Track): Lyrics | null | undefined {
  const key = lyricsKey(track)
  return cache.has(key) ? (cache.get(key) ?? null) : undefined
}

/** Fire-and-forget background fetch so lyrics are ready before the panel opens. */
export function prefetchLyrics(track: Track | null | undefined): void {
  if (!track) return
  if (peekLyrics(track) !== undefined) return
  void getLyrics(track).catch(() => null)
}

export function getLyrics(track: Track): Promise<Lyrics | null> {
  const key = lyricsKey(track)
  if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null)
  const existing = inflight.get(key)
  if (existing) return existing
  const run = fetchLyrics(track)
    .then(({ lyrics, failed }) => {
      // Cache hits AND genuine misses (null) for the session so a song
      // without lyrics is never looked up twice. A total network failure
      // is NOT cached — reopening the panel retries instead of showing
      // "no lyrics" until reload. Evict oldest, never clear all.
      if (!failed) {
        if (cache.size >= 160) {
          for (const oldest of [...cache.keys()].slice(0, 40)) cache.delete(oldest)
        }
        cache.set(key, lyrics)
      }
      return lyrics
    })
    .catch(() => null)
    .finally(() => inflight.delete(key))
  inflight.set(key, run)
  return run
}
