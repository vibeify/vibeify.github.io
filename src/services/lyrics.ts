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
  return stripTranslationLines(dedupeLyricLines(lines.sort((a, b) => a.time - b.time)))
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

/**
 * Translation-line stripping. Some LRCLIB records interleave an English
 * translation after every original line — usually parenthesised, each
 * with its own timestamp, e.g. "Ho, tum jo aaye zindagi mein…" then
 * "(Oh, since you came into my life…)". Sung lines only should render
 * and flash, so clearly-translated lines are removed. Kept lines keep
 * their exact timestamps (the previous line simply stays active
 * through the removed span — no sync shift).
 *
 * Guards so genuine lyrics survive:
 *  - English songs: no Hindi/Devanagari context, nothing is stripped,
 *    parenthetical backing vocals ("(yeah)") stay.
 *  - A lone short English parenthesis in a Hindi song (a sung English
 *    ad-lib) stays; removal needs an alternating pattern (>=2
 *    candidates) or one long sentence-like translation.
 *  - Non-parenthesised English is removed only as alternating
 *    singletons between Hindi lines — an English verse block (genuine
 *    code-switching) is never touched.
 *  - Roman-Hindi backing lines in parentheses stay (Hindi markers).
 *
 * Applies to every song through parseSynced/cleanPlainLyrics — no
 * per-song special cases. Provider responses are cached raw, so
 * previously cached mixed lyrics are re-cleaned on every read and
 * heal automatically after deploy; the in-memory cache is session-only.
 */
const DEVANAGARI = /[\u0900-\u097F]/
const HINDI_WORDS = new Set((
  'hai hain ho hoga hogi mein mujhe tujhe tumhe tum tera teri tere mera meri mere ' +
  'dil zindagi mohabbat ishq pyaar pyar aaye aaya aayi gaya gayi raha rahi hua hui ' +
  'kya kyun kaise kab jab tab bhi toh nahi nahin sapne sapna chaahaton chahaton ' +
  'baat ban bani aankhon aankhen saanson saans dhadkan khushbu khushboo raat din ' +
  'subah shaam chaand chand taare sitaare duniya jahaan jahan khuda rab dua ' +
  'yaar yaara sajna sajni balma piya jaan jaana deewana deewani pagal aashiq ' +
  'tere liye bina tere saath hum humko hamko apna apni apne khud khudko ' +
  'raha tha thi the kar karke kiya kiye hoke hokar mil mila mili mile milke ' +
  'chala chali chale aao jaao dekho suno bolo kaho kehta kehti kehte ' +
  'lagta lagti lagte hota hoti hote raha rahe rahein jaaye jaayein aayein ' +
  'kabhi kabhie kahin wahin yahin wahaan yahaan udhar idhar kidhar jidhar ' +
  'itna itni itne utna kitna kitni kitne aisa aisi aise waisa waisi waise ' +
  'mera tera uska iska unka inka kiska jiska sab sabhi kuch kuchh koi koyi ' +
  'wala wali wale waala waali waale gaya gayi gaye aaya aayi aaye ' +
  'chahat chahatein armaan tamanna hasrat fitoor junoon sukoon chain ' +
  'barsaat baarish boondein hawa hawayein khamoshi tanhai judai bewafa wafa'
).split(' '))
const ENGLISH_WORDS = new Set((
  'the and you your yours my mine me i we our us he she his her hers they them their ' +
  'is are was were be been being am do does did done have has had will would shall ' +
  'should can could may might must not no yes oh yeah ' +
  'since came come comes coming into life everything turned turn turns perfect ' +
  'dreams dream love loved loving heart hearts world tonight today tomorrow yesterday ' +
  'forever always never ever with without for from of in on at to by about over under ' +
  'again away back down up out off through when where what why how who whom whose ' +
  'this that these those there here then than so such only just even still ' +
  'feel feeling feels felt know knows knew see sees saw look looks looking ' +
  'want wants wanted need needs needed make makes made take takes took give gives gave ' +
  'hold holds holding keep keeps kept let lets get gets got go goes went gone ' +
  'stay stays stayed wait waits waiting fall falls fell falling fly flies flying ' +
  'shine shines shining bright light lights dark darkness sky stars star moon sun ' +
  'beautiful beauty sweet darling baby girl boy man woman life lives living alive ' +
  'breath breathe breathing eyes eye face smile tears cry crying pain hurt ' +
  'because if but or as an a it its itself yourself myself himself herself ' +
  'every each all any some none one two first last more most much many ' +
  'very really truly honestly completely finally suddenly slowly gently softly'
).split(' '))

const wordsOf = (text: string): string[] =>
  text.toLowerCase().replace(/['’]/g, '').split(/[^a-z]+/).filter(Boolean)

interface LineLang { hindi: number; english: number; devanagari: boolean; words: number }
function langOf(text: string): LineLang {
  const words = wordsOf(text)
  let hindi = 0
  let english = 0
  for (const w of words) {
    if (HINDI_WORDS.has(w)) hindi++
    if (ENGLISH_WORDS.has(w)) english++
  }
  return { hindi, english, devanagari: DEVANAGARI.test(text), words: words.length }
}

/** Section labels / credits / provider junk — never sung. */
function isJunkLine(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  if (/^[[(]?\s*(verse|chorus|pre[- ]?chorus|post[- ]?chorus|bridge|intro|outro|hook|refrain|interlude|instrumental|breakdown|drop|build[- ]?up|part|stanza|mukhda|antara|antaras|sargam|alaap|alap)\s*\d*\s*[\])]?\s*:?$/i.test(t)) return true
  if (/^(lyrics|written|composed|music|singer|singers|vocals?|artist|album|label|produced|producer|arranged|translation|translated|english translation|hindi lyrics|song)\s*(by|:|-)/i.test(t)) return true
  if (/lyrics\s+(powered|provided|by)\b/i.test(t)) return true
  if (/^https?:\/\//i.test(t) || /\bwww\./i.test(t)) return true
  if (/^\*.*\*$/.test(t) && t.length < 40) return true
  return false
}

/** Inner text when the whole line is one parenthesised/bracketed aside. */
function wrappedInner(text: string): string | null {
  const m = text.trim().match(/^[([]\s*(.+?)\s*[)\]]\.?$/)
  return m ? m[1] : null
}

const isHindiContext = (l: LineLang) => l.devanagari || l.hindi >= 2 || (l.hindi >= 1 && l.hindi >= l.english)
const isEnglishSentence = (l: LineLang) =>
  !l.devanagari && l.words >= 3 && l.english >= 2 && l.english > l.hindi * 2

/** Decide which of these lyric texts are translation/junk lines. */
function translationFlags(texts: string[]): boolean[] {
  const langs = texts.map(langOf)
  const flags = texts.map((t) => isJunkLine(t))
  const hindiLines = langs.filter((l, i) => !flags[i] && texts[i].trim() && isHindiContext(l)).length
  const contentLines = texts.filter((t, i) => t.trim() && !flags[i]).length
  // No Hindi context (English/other-language song): keep everything sung.
  if (!hindiLines || hindiLines < contentLines * 0.25) return flags

  // Parenthesised English asides in a Hindi song = translation candidates.
  const parenCandidates: number[] = []
  texts.forEach((t, i) => {
    if (flags[i] || !t.trim()) return
    const inner = wrappedInner(t)
    if (inner === null) return
    const l = langOf(inner)
    if (isEnglishSentence(l)) parenCandidates.push(i)
  })
  const longCandidate = parenCandidates.some((i) => langs[i].words >= 6)
  if (parenCandidates.length >= 2 || longCandidate) {
    for (const i of parenCandidates) flags[i] = true
  }

  // Non-parenthesised English singletons alternating between Hindi
  // lines (original, translation, original, translation…). Blocks of
  // 2+ English lines are a genuine verse — never touched.
  const bare: number[] = []
  texts.forEach((t, i) => {
    if (flags[i] || !t.trim() || wrappedInner(t) !== null) return
    if (!isEnglishSentence(langs[i])) return
    const prev = [...texts.keys()].slice(0, i).reverse()
      .find((j) => texts[j].trim() && !flags[j])
    const next = texts.findIndex((x, j) => j > i && x.trim() && !flags[j])
    const prevHindi = prev !== undefined && isHindiContext(langs[prev])
    const nextHindi = next !== -1 && isHindiContext(langs[next])
    const prevEnglish = prev !== undefined && isEnglishSentence(langs[prev]) && wrappedInner(texts[prev]) === null
    const nextEnglish = next !== -1 && isEnglishSentence(langs[next]) && wrappedInner(texts[next]) === null
    if (prevHindi && (nextHindi || next === -1) && !prevEnglish && !nextEnglish) bare.push(i)
  })
  if (bare.length >= 2 || (bare.length === 1 && parenCandidates.length >= 1)) {
    for (const i of bare) flags[i] = true
  }
  return flags
}

/** Strip an inline "(English translation)" tail from a Hindi line. */
function stripInlineTranslation(text: string): string {
  const m = text.match(/^(.*?)\s*[([]([^)\]]{12,})[)\]]\s*$/)
  if (!m) return text
  const head = langOf(m[1])
  const tail = langOf(m[2])
  if (isHindiContext(head) && isEnglishSentence(tail)) return m[1].trim()
  return text
}

export function stripTranslationLines(lines: LyricLine[]): LyricLine[] {
  if (!lines.length) return lines
  const flags = translationFlags(lines.map((l) => l.text))
  const out: LyricLine[] = []
  lines.forEach((line, i) => {
    if (flags[i]) return
    out.push({ time: line.time, text: stripInlineTranslation(line.text) })
  })
  // Never strip a song down to nothing — fall back to the original.
  return out.some((l) => l.text.trim()) ? out : lines
}

export function cleanPlainLyrics(raw: string): string {
  if (typeof raw !== 'string') return ''
  const rows = raw.replace(/\r\n?/g, '\n').split('\n')
  const flags = translationFlags(rows)
  const kept = rows
    .filter((_, i) => !flags[i])
    .map((row) => stripInlineTranslation(row.trim()))
  const out = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return out || raw.trim()
}

const toLyrics = (r: LrclibRecord | null | undefined): Lyrics | null => {
  if (!r) return null
  if (r.instrumental) return { synced: null, plain: null, instrumental: true, source: 'LRCLIB' }
  const synced = typeof r.syncedLyrics === 'string' ? parseSynced(r.syncedLyrics) : null
  const plain = typeof r.plainLyrics === 'string' && r.plainLyrics.trim()
    ? cleanPlainLyrics(r.plainLyrics) || null
    : null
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
      return { synced: null, plain: cleanPlainLyrics(r.plainLyrics), instrumental: false, source: 'LRCLIB' }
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
        const plain = typeof data?.lyrics === 'string' ? cleanPlainLyrics(data.lyrics) : ''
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
      const plain = typeof got?.lyrics === 'string' ? cleanPlainLyrics(got.lyrics) : ''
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
