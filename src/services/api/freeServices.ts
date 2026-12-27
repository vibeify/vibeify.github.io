import { httpJson } from './http.ts'

/**
 * Extra no-key free services (Krishna: "sirf bina key wali add karo").
 * Browsing/enrichment only — Krishna's Cloudflare API stays
 * play/download-only, and nothing here touches playback.
 *
 *   ListenBrainz Labs  labs.api.listenbrainz.org/similar-artists
 *     Real listening-data similar artists (CORS *, no key). Needs a
 *     MusicBrainz artist id, resolved via the MusicBrainz artist
 *     search already in the catalog stack and cached for 30 days.
 *     Probed 2026-12-27: Shreya Ghoshal -> Arijit Singh, KK, Mohit
 *     Chauhan, Atif Aslam... (100 neighbours, strong Bollywood data).
 *   Wikipedia          en.wikipedia.org action API (origin=*, no key)
 *     Artist biography + photo fallback for the artist page, only on
 *     an exact-title page so a wrong person can never appear.
 *
 * Probed and deliberately NOT added:
 *   Openverse audio — anonymous tier throttled (429, ~36 min wait),
 *     unusable without registration.
 *   Internet Archive audio search — results are mostly pirated/junk
 *     uploads with poor metadata ("Pagal World" rips); adding it
 *     would pollute search/Home. Quality fails the bar.
 *   ListenBrainz top-recordings/popularity — 401 without auth.
 *
 * Everything goes through the central http layer: per-host rate
 * limits, in-flight dedupe, IndexedDB TTL cache + SWR, abort support.
 */

const DAY = 24 * 60 * 60 * 1000

const norm = (s: string): string =>
  (typeof s === 'string' ? s : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const cleanName = (name: string): string =>
  (typeof name === 'string' ? name : '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

/* ------------------------------------------------ ListenBrainz ----- */

interface MbArtist {
  id?: string
  name?: string
  score?: number
  type?: string
}

/** Exact-name MusicBrainz artist id, or null. A fuzzy id would pull
 *  a stranger's similar-artist graph into radio, so no guessing. */
export function pickArtistMbid(payload: unknown, name: string): string | null {
  const artists = (payload as { artists?: MbArtist[] })?.artists
  if (!Array.isArray(artists)) return null
  const want = norm(cleanName(name))
  if (!want) return null
  const exact = artists
    .filter((a) => a.id && a.name && norm(a.name) === want && (a.score ?? 0) >= 90)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  return exact[0]?.id ?? null
}

async function musicBrainzArtistMbid(name: string, signal?: AbortSignal): Promise<string | null> {
  const q = cleanName(name)
  if (!q) return null
  const data = await httpJson(
    `https://musicbrainz.org/ws/2/artist/?query=${encodeURIComponent(`artist:"${q}"`)}&fmt=json&limit=5`,
    {
      signal, timeoutMs: 8000, retries: 0,
      cacheTtlMs: 30 * DAY, staleTtlMs: 90 * DAY, swr: true,
      shouldCache: (d: unknown) => Array.isArray((d as { artists?: unknown[] })?.artists),
    },
  )
  return pickArtistMbid(data, q)
}

interface LbSimilar {
  name?: string
  score?: number
}

/** Map the Labs payload to neighbour names, closest first. */
export function mapSimilarArtists(payload: unknown, selfName: string, limit = 12): string[] {
  if (!Array.isArray(payload)) return []
  const self = norm(cleanName(selfName))
  const seen = new Set<string>([self])
  return (payload as LbSimilar[])
    .filter((a) => typeof a?.name === 'string' && a.name.trim())
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .map((a) => a.name!.trim())
    .filter((name) => {
      const key = norm(name)
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, Math.max(0, limit))
}

const LB_ALGORITHM =
  'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30'

/**
 * Similar artists from real ListenBrainz listening data. Returns []
 * on any failure (unknown artist, MusicBrainz busy, offline) so
 * radio/recommendations fall back to the curated clusters untouched.
 */
export async function listenBrainzSimilarArtists(
  name: string,
  limit = 12,
  signal?: AbortSignal,
): Promise<string[]> {
  try {
    const mbid = await musicBrainzArtistMbid(name, signal)
    if (!mbid) return []
    const data = await httpJson(
      `https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=${mbid}&algorithm=${LB_ALGORITHM}`,
      {
        signal, timeoutMs: 8000, retries: 0,
        cacheTtlMs: 7 * DAY, staleTtlMs: 30 * DAY, swr: true,
        shouldCache: (d: unknown) => Array.isArray(d),
      },
    )
    return mapSimilarArtists(data, name, limit)
  } catch {
    return []
  }
}

/* --------------------------------------------------- Wikipedia ----- */

export interface WikipediaArtist {
  title: string
  /** Intro extract, capped for the About section. */
  bio: string
  /** Real artist photo when the page has one (never a song poster). */
  photo: string | null
  url: string
}

interface WikiPage {
  title?: string
  extract?: string
  missing?: string
  thumbnail?: { source?: string }
  pageprops?: { disambiguation?: string }
}

/**
 * Map the action-API payload. Exact-title guard: the resolved page
 * (after redirects) must be the artist's own page — "Name" or
 * "Name (singer)" style — and not a disambiguation page.
 */
export function mapWikipediaArtist(payload: unknown, name: string): WikipediaArtist | null {
  const pages = (payload as { query?: { pages?: Record<string, WikiPage> } })?.query?.pages
  if (!pages || typeof pages !== 'object') return null
  const page = Object.values(pages)[0]
  if (!page || page.missing !== undefined || !page.title) return null
  if (page.pageprops && 'disambiguation' in page.pageprops) return null
  const want = norm(cleanName(name))
  const got = norm(page.title.replace(/\s*\([^)]*\)\s*$/, ''))
  if (!want || got !== want) return null
  const raw = (page.extract || '').replace(/\s+/g, ' ').trim()
  if (raw.length < 80) return null
  // Cap at a sentence boundary so the About block stays tidy.
  let bio = raw
  if (bio.length > 900) {
    const cut = bio.slice(0, 900)
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('। '))
    bio = (lastStop > 300 ? cut.slice(0, lastStop + 1) : cut.trim()) + '…'
  }
  const photo =
    typeof page.thumbnail?.source === 'string' && /^https:\/\//i.test(page.thumbnail.source)
      ? page.thumbnail.source
      : null
  return {
    title: page.title,
    bio,
    photo,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
  }
}

/** Artist biography + photo from Wikipedia, or null. Cached 30 days. */
export async function wikipediaArtist(
  name: string,
  signal?: AbortSignal,
): Promise<WikipediaArtist | null> {
  const q = cleanName(name)
  if (!q) return null
  try {
    const data = await httpJson(
      'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*' +
        '&prop=extracts|pageimages|pageprops&exintro=1&explaintext=1&redirects=1' +
        `&piprop=thumbnail&pithumbsize=600&titles=${encodeURIComponent(q)}`,
      {
        signal, timeoutMs: 8000, retries: 0,
        cacheTtlMs: 30 * DAY, staleTtlMs: 90 * DAY, swr: true,
        shouldCache: (d: unknown) =>
          !!(d as { query?: { pages?: unknown } })?.query?.pages,
      },
    )
    return mapWikipediaArtist(data, q)
  } catch {
    return null
  }
}
