import type { Album, Playlist, Track } from '../types'
import { cleanTitle, dedupe, isPreviewOnlyTrack, isUnresolvableTrack, leadArtist, mergeTrackCopies, normTitle, sameSong, songKey } from '../utils/format.ts'
import { searchTracks } from './api/saavn.ts'
import { listenBrainzSimilarArtists } from './api/freeServices.ts'

/**
 * VIBEIFY recommendation engine — explicit HYBRID, fully client-side.
 *
 * The catalog API only offers /api/search + /api/stream, so taste is
 * modelled locally (liked / recent / stats / follows / playlists),
 * candidates come from a small set of parallel seed searches, and every
 * candidate is scored, deduped and diversity-filtered here. Nothing is
 * invented: every recommended track is a real search result.
 *
 * Hybrid blend (each component normalised 0-100, see scoreCandidate).
 * Established listeners get the PDF formula
 *   Score = 0.30*Content + 0.30*Behaviour + 0.20*User(CF)
 *         + 0.10*Discovery + 0.10*Popularity
 *   1. Content — artist affinity, curated similar-artist clusters,
 *      language, mood, liked title vocabulary, duration fit.
 *   2. Behaviour — completion vs early skip, recency decay, repeat
 *      penalties, search intent, daypart, already-heard penalties,
 *      explicit "Not interested" artist penalty.
 *   3. User / Collaborative — item-item (artist-artist) co-occurrence
 *      cosine similarity learned from this device's implicit-feedback
 *      sessions (playlists, liked chunks, recent windows, co-credits).
 *      HONESTY NOTE: there is no multi-user dataset available client-side
 *      (Firebase stats are admin-only aggregate counts), so this is
 *      on-device implicit-feedback CF, NOT cross-user CF. No cross-user
 *      data is faked and no Firebase reads/writes are added for it.
 *   4. Discovery — novelty near taste: unfamiliar artist, unplayed,
 *      deeper in the catalog pools, yet cluster/CF-adjacent.
 *   5. Popularity — pool position / cross-pool surfacing prior.
 *
 * Cold-start reweighting (see buildTasteProfile): weights interpolate
 * with history strength s = 1 - exp(-signals/18) from guest
 * {content .40, behaviour .05, collaborative 0, discovery .05,
 * popularity .50} to the established formula above. Thin history
 * therefore leans on content+popularity and barely trusts the sparse
 * CF matrix; if the matrix has no neighbours for the top artists its
 * weight folds back into content (the one documented deviation).
 *
 * Signal weights (SIGNAL_WEIGHTS) feed artist affinity: complete +3,
 * like +5, playlist +6 (capped per artist), replay +4, early-skip -4,
 * not-interested -10 (track hard-excluded; artist penalty decays with
 * a 60-day half-life). Signals are deduped by title/artist so one song
 * saved in five playlists cannot count five times. There is no
 * backend: no Postgres/Redis/cross-user model exists or is simulated;
 * the bundle is cached on-device (memory + localStorage) as fallback.
 */

// ---------------------------------------------------------------- taste ---

export type Language = 'hindi' | 'punjabi' | 'english' | 'bhojpuri' | 'other'
export type Mood = 'romantic' | 'sad' | 'party' | 'chill' | 'energetic' | 'devotional' | 'nostalgic'

export interface TasteInput {
  liked: Track[]
  recent: Track[]
  followedArtists: string[]
  playlists: Playlist[]
  savedAlbums: Album[]
  /** From listening stats: lead-artist name -> plays/seconds. */
  artistStats: { name: string; plays: number; seconds: number }[]
  /** From listening stats: track id -> play count. */
  trackPlays: Record<string, number>
  /** Track id -> plays + listened seconds (completion / skip signal). */
  trackStats?: Record<string, { plays: number; seconds: number }>
  searchHistory?: string[]
  /** Explicit negative feedback; hard-excluded from every recommendation. */
  notInterested?: { track: Track; at?: number }[]
  /** Cold-start taste-picker artists (explicit taste, like a follow). */
  tasteArtists?: string[]
}

/** PDF signal weights for artist affinity (see header). */
export const SIGNAL_WEIGHTS = {
  complete: 3,
  like: 5,
  playlist: 6,
  replay: 4,
  earlySkip: -4,
  notInterested: -10,
} as const

export interface TasteProfile {
  /** Normalised artist key -> affinity weight (higher = stronger taste). */
  artistWeights: Record<string, number>
  /** Normalised artist key -> display name as credited. */
  artistNames: Record<string, string>
  topArtists: { name: string; key: string; weight: number }[]
  languages: Record<Language, number>
  moods: Partial<Record<Mood, number>>
  /** Liked track ids + normalised titles (never recommend these back). */
  likedIds: Set<string>
  likedTitles: Set<string>
  /** Titles already in the user's playlists (deprioritised, not banned). */
  playlistTitles: Set<string>
  /** Recently played, most recent first (ids + titles). */
  recentIds: string[]
  recentTitles: Set<string>
  trackPlays: Record<string, number>
  hasHistory: boolean
  /** Most recent meaningful seed track ("Because you listened to …"). */
  seedTrack: Track | null
  seedTracks: Track[]
  searchTerms: string[]
  /** Artists who co-occur with favourites in liked/playlists (learned similarity). */
  coArtists: { name: string; key: string; weight: number }[]
  /** Title words the user keeps liking (dil, raat, …) -> weight. */
  titleWords: Record<string, number>
  /** Artists repeatedly skipped (many plays, few seconds). */
  skippedArtists: Set<string>
  onRepeat: Track[]
  topMood: Mood | null
  topLanguage: Language
  fingerprint: string
  // --- Hybrid engine fields (additive; older consumers ignore them) ---
  /**
   * Artist-artist CF matrix: key -> neighbour key -> cosine similarity
   * (0-1) from on-device implicit-feedback sessions. Bounded: at most
   * 240 artists, 24 neighbours each (see buildCoOccurrence).
   */
  coOccurrence: Record<string, Record<string, number>>
  /** Lead-artist key -> mean completion ratio 0-1 (listened / duration). */
  artistCompletion: Record<string, number>
  /** Lead-artist key -> plays behind the completion estimate. */
  artistCompletionPlays: Record<string, number>
  /** Lead-artist key -> recency 0-1 (1 = most recently played artist). */
  recentArtistRecency: Record<string, number>
  /** Artist keys the user explicitly searched for (search intent). */
  searchArtistKeys: string[]
  /** Median liked/recent track duration in seconds; 0 when unknown. */
  typicalDuration: number
  /** Not-interested track ids + normalised titles (hard exclusion). */
  notInterestedIds: Set<string>
  notInterestedTitles: Set<string>
  /** Lead-artist key -> decayed not-interested penalty magnitude (0-20). */
  notInterestedArtistPenalty: Record<string, number>
  /** 0 = guest/no history, ->1 = established listener. */
  historyStrength: number
  /** Cold-start-reweighted hybrid blend weights; always sum to 1. */
  blendWeights: BlendWeights
}

/** Hybrid blend weights (content / collaborative / behaviour / popularity). */
export interface BlendWeights {
  content: number
  collaborative: number
  behaviour: number
  discovery: number
  popularity: number
}

/** Per-component scores for one recommendation, each normalised 0-100. */
export interface ScoreBreakdown {
  content: number
  collaborative: number
  behaviour: number
  discovery: number
  popularity: number
}

export const artistKey = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const creditsOf = (t: Track): string[] =>
  t.artist.split(',').map((p) => p.trim()).filter(Boolean).slice(0, 4)

// ------------------------------------------------------- similar artists ---
// Curated clusters of Indian/global music. Artists in one cluster are
// treated as similar to each other (first entries = closest neighbours).

const CLUSTERS: string[][] = [
  // Hindi romantic male playback
  ['Arijit Singh', 'Atif Aslam', 'Armaan Malik', 'Jubin Nautiyal', 'Darshan Raval', 'Vishal Mishra', 'B Praak', 'Stebin Ben', 'Ankit Tiwari', 'Mohammed Irfan', 'Akhil Sachdeva', 'Papon', 'Javed Ali', 'Mohit Chauhan', 'KK', 'Shaan', 'Sachet Tandon'],
  // Hindi female playback
  ['Shreya Ghoshal', 'Sunidhi Chauhan', 'Palak Muchhal', 'Tulsi Kumar', 'Asees Kaur', 'Jonita Gandhi', 'Shilpa Rao', 'Neha Kakkar', 'Alka Yagnik', 'Kavita Krishnamurthy', 'Monali Thakur', 'Parampara Tandon', 'Dhvani Bhanushali', 'Kanika Kapoor'],
  // Punjabi pop
  ['Diljit Dosanjh', 'AP Dhillon', 'Karan Aujla', 'Shubh', 'Guru Randhawa', 'Harrdy Sandhu', 'Jass Manak', 'Parmish Verma', 'Ammy Virk', 'Mankirt Aulakh', 'Ninja', 'Jazzy B', 'Sidhu Moose Wala', 'Bohemia', 'Singga'],
  // Desi hip-hop / rap-pop
  ['Yo Yo Honey Singh', 'Badshah', 'Divine', 'Raftaar', 'Ikka', 'King', 'Emiway Bantai', 'MC Stan', 'Seedhe Maut', 'Kr$na', 'Fotty Seven'],
  // Indie / acoustic Hindi
  ['Prateek Kuhad', 'Anuv Jain', 'Aditya Rikhari', 'Zaeden', 'Ritviz', 'The Local Train', 'Ankur Tewari', 'Osho Jain', 'When Chai Met Toast', 'Arpit Bala', 'Faheem Abdullah'],
  // Composers / music directors
  ['A.R. Rahman', 'Pritam', 'Amit Trivedi', 'Vishal-Shekhar', 'Shankar-Ehsaan-Loy', 'Mithoon', 'Tanishk Bagchi', 'Sachet-Parampara', 'Himesh Reshammiya', 'Anirudh Ravichander', 'Jaani', 'Shankar Mahadevan', 'Sukhwinder Singh', 'Arko', 'Jeet Gannguli'],
  // Sufi / ghazal / soulful
  ['Nusrat Fateh Ali Khan', 'Rahat Fateh Ali Khan', 'Kailash Kher', 'Jagjit Singh', 'Pankaj Udhas', 'Ghulam Ali', 'Mehdi Hassan', 'Hariharan', 'Suresh Wadkar'],
  // Golden era / 90s classics
  ['Kishore Kumar', 'Mohammed Rafi', 'Lata Mangeshkar', 'Asha Bhosle', 'Mukesh', 'Kumar Sanu', 'Udit Narayan', 'Sonu Nigam', 'Abhijeet Bhattacharya', 'Manna Dey', 'S.P. Balasubrahmanyam'],
  // English pop
  ['Ed Sheeran', 'Justin Bieber', 'Shawn Mendes', 'Charlie Puth', 'Bruno Mars', 'Dua Lipa', 'Ariana Grande', 'Taylor Swift', 'Billie Eilish', 'The Weeknd', 'Post Malone', 'Selena Gomez'],
  // English bands / EDM
  ['Imagine Dragons', 'Coldplay', 'OneRepublic', 'Maroon 5', 'Alan Walker', 'Marshmello', 'The Chainsmokers', 'Avicii', 'Linkin Park'],
  // Bhojpuri
  ['Pawan Singh', 'Khesari Lal Yadav', 'Ritesh Pandey', 'Pramod Premi Yadav', 'Neelkamal Singh', 'Shilpi Raj', 'Antara Singh Priyanka', 'Arvind Akela Kallu'],
  // Devotional
  ['Anup Jalota', 'Anuradha Paudwal', 'Narendra Chanchal', 'Gulshan Kumar', 'Lakhbir Singh Lakkha'],
]

const SIMILAR = new Map<string, string[]>()
for (const cluster of CLUSTERS) {
  cluster.forEach((name, i) => {
    // Neighbours first (closest in the list), then the rest of the cluster.
    const others = cluster
      .filter((_, j) => j !== i)
      .sort((a, b) => Math.abs(cluster.indexOf(a) - i) - Math.abs(cluster.indexOf(b) - i))
    SIMILAR.set(artistKey(name), others)
  })
}

export const similarArtistsFor = (name: string): string[] => SIMILAR.get(artistKey(name)) || []

const PUNJABI_ARTISTS = new Set(CLUSTERS[2].map(artistKey))
const ENGLISH_ARTISTS = new Set([...CLUSTERS[8], ...CLUSTERS[9]].map(artistKey))
const BHOJPURI_ARTISTS = new Set(CLUSTERS[10].map(artistKey))
const CLASSIC_ARTISTS = new Set(CLUSTERS[7].map(artistKey))

const HINDI_WORDS = /\b(dil|ishq|pyaar|pyar|mohabbat|tere|tera|meri|mera|tum|tumhi|hai|ho|na|naina|sajna|sanam|jaan|zindagi|raat|chand|baarish|aashiqui|deewana|bewafa|dard|judai|tanhai|khuda|rab|soniye|heer|ranjha|gal|kudi|mundya|nach|bhangra)\b/i
const ENGLISH_WORDS = /\b(love|you|me|my|the|night|heart|dance|baby|forever|stay|perfect|beautiful|someone|without|never|always|fire|light|dream|young|free)\b/i

export function detectLanguage(t: Track): Language {
  const lead = artistKey(leadArtist(t))
  if (PUNJABI_ARTISTS.has(lead)) return 'punjabi'
  if (BHOJPURI_ARTISTS.has(lead)) return 'bhojpuri'
  if (ENGLISH_ARTISTS.has(lead)) return 'english'
  const text = `${cleanTitle(t.title)} ${t.artist}`
  if (/\bpunjabi\b/i.test(text)) return 'punjabi'
  if (/\bbhojpuri\b/i.test(text)) return 'bhojpuri'
  const hindi = HINDI_WORDS.test(text)
  const english = ENGLISH_WORDS.test(text)
  if (english && !hindi) return 'english'
  return 'hindi'
}

const MOOD_WORDS: Record<Mood, RegExp> = {
  romantic: /\b(ishq|pyaar|pyar|mohabbat|dil|sanam|sajna|naina|aashiqui|deewana|romantic|love|heer|soniye|jaan)\b/i,
  sad: /\b(dard|judai|tanhai|bewafa|rona|aansoo|gam|gham|adhura|toota|bichhad|sad|alone|broken)\b/i,
  party: /\b(party|dance|nach|dj|bhangra|club|groove|swag|bottle|daaru|peg)\b/i,
  chill: /\b(lofi|lo-fi|chill|slow|acoustic|unplugged|sukoon|raat|baarish|coffee|midnight)\b/i,
  energetic: /\b(workout|gym|power|boss|king|attitude|motivation|zinda|josh|fire|beast)\b/i,
  devotional: /\b(bhajan|aarti|shiv|krishna|ram|hanuman|mata|devi|bhakti|chalisa|mantra)\b/i,
  nostalgic: /\b(90s|80s|old|classic|retro|evergreen|golden|purane)\b/i,
}

export function detectMoods(t: Track): Mood[] {
  const text = `${cleanTitle(t.title)} ${t.artist}`
  const moods = (Object.keys(MOOD_WORDS) as Mood[]).filter((m) => MOOD_WORDS[m].test(text))
  if (CLASSIC_ARTISTS.has(artistKey(leadArtist(t))) && !moods.includes('nostalgic')) moods.push('nostalgic')
  return moods
}

const MOOD_QUERY: Record<Mood, string> = {
  romantic: 'romantic hindi songs',
  sad: 'sad hindi songs',
  party: 'punjabi party songs',
  chill: 'chill lofi hindi',
  energetic: 'energetic dance songs',
  devotional: 'bhajan devotional songs',
  nostalgic: '90s hindi classics',
}

const LANGUAGE_QUERY: Record<Language, string> = {
  hindi: 'trending hindi songs',
  punjabi: 'punjabi hits',
  english: 'english hits',
  bhojpuri: 'bhojpuri hits songs',
  other: 'trending hindi songs',
}

// ------------------------------------------------------------ profile ---

/**
 * Collaborative filtering, on-device: artist-artist co-occurrence from
 * implicit-feedback "sessions" — each playlist, chunks of the liked
 * set, sliding windows over recent plays, and co-credited tracks.
 * Artists that keep showing up together in THIS user's library are
 * similar for this user, beyond the curated clusters.
 *
 * Bounded by construction (no O(n^2) blowup on huge libraries):
 * at most 200 sessions, at most 16 distinct artists kept per session
 * (the most frequent ones), at most 240 artists in the matrix and 24
 * neighbours per artist. Worst case pair increments are therefore
 * 200 * (16*15/2) = 24k, trivial on a phone.
 * Similarity is cosine-normalised: co(a,b) / sqrt(freq(a) * freq(b)),
 * where freq is the weighted number of sessions containing the artist,
 * so one giant playlist cannot make everything look identical.
 */
function buildCoOccurrence(input: TasteInput): Record<string, Record<string, number>> {
  const MAX_SESSIONS = 200
  const MAX_PER_SESSION = 16
  const MAX_ARTISTS = 240
  const MAX_NEIGHBOURS = 24
  const sessions: { keys: string[]; weight: number }[] = []
  const pushSession = (names: string[], weight: number) => {
    if (sessions.length >= MAX_SESSIONS) return
    const counts = new Map<string, number>()
    for (const name of names) {
      const key = artistKey(name)
      if (key.length >= 3) counts.set(key, (counts.get(key) || 0) + 1)
    }
    if (counts.size < 2) return
    const keys = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_PER_SESSION)
      .map(([key]) => key)
    sessions.push({ keys, weight })
  }

  // Playlists are the strongest "these belong together" signal.
  for (const p of input.playlists.slice(0, 40)) {
    pushSession(p.tracks.slice(0, 60).map((t) => leadArtist(t)), 1)
  }
  // Liked set, chunked so a 500-song liked list is many small sessions
  // (neighbours in the list were saved in the same era of taste), not
  // one giant clique.
  for (let i = 0; i < input.liked.length && i < 120; i += 12) {
    pushSession(input.liked.slice(i, i + 12).map((t) => leadArtist(t)), 1.2)
  }
  // Recent plays: sliding windows = listening sessions.
  for (let i = 0; i + 2 <= input.recent.length && i < 80; i += 4) {
    pushSession(input.recent.slice(i, i + 8).map((t) => leadArtist(t)), 1)
  }
  // Co-credits: artists on the same track belong together.
  const credited = [...input.liked.slice(0, 80), ...input.recent.slice(0, 50)]
  for (const t of credited) {
    const credits = creditsOf(t)
    if (credits.length > 1) pushSession(credits, 0.7)
  }

  const freq: Record<string, number> = {}
  for (const s of sessions) for (const k of s.keys) freq[k] = (freq[k] || 0) + s.weight
  const kept = new Set(
    Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, MAX_ARTISTS).map(([k]) => k),
  )
  const co: Record<string, Record<string, number>> = {}
  for (const s of sessions) {
    const keys = s.keys.filter((k) => kept.has(k))
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const [a, b] = [keys[i], keys[j]]
        ;(co[a] ||= {})[b] = (co[a][b] || 0) + s.weight
        ;(co[b] ||= {})[a] = (co[b][a] || 0) + s.weight
      }
    }
  }
  const matrix: Record<string, Record<string, number>> = {}
  for (const [a, neighbours] of Object.entries(co)) {
    const sims = Object.entries(neighbours)
      .map(([b, count]) => [b, count / Math.sqrt((freq[a] || 1) * (freq[b] || 1))] as const)
      .filter(([, sim]) => sim >= 0.05)
      .sort((x, y) => y[1] - x[1])
      .slice(0, MAX_NEIGHBOURS)
    if (sims.length) matrix[a] = Object.fromEntries(sims)
  }
  return matrix
}

export function buildTasteProfile(input: TasteInput): TasteProfile {
  const weights: Record<string, number> = {}
  const names: Record<string, string> = {}
  const languages: Record<Language, number> = { hindi: 0, punjabi: 0, english: 0, bhojpuri: 0, other: 0 }
  const moods: Partial<Record<Mood, number>> = {}

  const addArtist = (name: string, w: number) => {
    if (!Number.isFinite(w) || w <= 0) return
    const key = artistKey(typeof name === 'string' ? name : '')
    if (!key || key.length < 3) return
    weights[key] = (weights[key] || 0) + w
    if (!names[key]) names[key] = name
  }
  const addTrack = (t: Track, w: number) => {
    creditsOf(t).forEach((c, i) => addArtist(c, i === 0 ? w : w * 0.45))
    languages[detectLanguage(t)] += w
    for (const m of detectMoods(t)) moods[m] = (moods[m] || 0) + w * 0.6
  }

  // Like +5, deduped by title (a song liked via two catalog copies is
  // still one signal).
  const likedSeen = new Set<string>()
  // Cap signal scans: liked is newest-first, so the first 250 carry
  // the taste; scanning all 1000 (regex mood/language per track) on
  // every profile build froze weak phones for no ranking gain.
  for (const t of input.liked.slice(0, 250)) {
    const key = normTitle(t.title)
    if (!key || likedSeen.has(key)) continue
    likedSeen.add(key)
    addTrack(t, SIGNAL_WEIGHTS.like)
  }
  // Recent plays decay by position (no per-play timestamps are stored,
  // so position is the honest time-decay proxy).
  input.recent.forEach((t, i) => addTrack(t, 2.6 * Math.pow(0.93, i)))
  input.followedArtists.forEach((name) => addArtist(name, 4))
  // Cold-start taste picks are explicit taste: same weight as a like.
  ;(input.tasteArtists || []).forEach((name) => addArtist(name, SIGNAL_WEIGHTS.like))
  input.savedAlbums.forEach((a) => addArtist(a.artist, 2))
  // Playlist +6, capped per artist and deduped by title across
  // playlists: three saved songs by one artist earn the full +6, one
  // song saved in five playlists still counts once, and one giant
  // playlist cannot drown out likes.
  const playlistPerArtist: Record<string, number> = {}
  const playlistSeen = new Set<string>()
  let playlistScanned = 0
  for (const p of input.playlists) {
    for (const t of p.tracks) {
      // Bounded scan (40 playlists x 500 tracks was 20k normTitle
      // calls per build); per-artist caps saturate long before this.
      if (++playlistScanned > 1200) break
      const titleKey = normTitle(t.title)
      if (!titleKey || playlistSeen.has(titleKey)) continue
      playlistSeen.add(titleKey)
      const lead = artistKey(leadArtist(t))
      if ((playlistPerArtist[lead] || 0) >= 4) continue
      playlistPerArtist[lead] = (playlistPerArtist[lead] || 0) + 1
      addTrack(t, 1.1) // language/mood/featured-credit colour
    }
  }
  for (const [lead, count] of Object.entries(playlistPerArtist)) {
    // Top the lead artist up to min(+6, 2 per saved song) in total.
    const target = Math.min(SIGNAL_WEIGHTS.playlist, count * 2)
    const already = count * 1.1
    if (target > already && names[lead]) addArtist(names[lead], target - already)
  }
  for (const s of input.artistStats) {
    addArtist(s.name, Math.min(8, 1.6 * Math.log1p(Math.max(0, s.plays || 0)) + Math.max(0, s.seconds || 0) / 900))
  }

  // Search intent is a strong Spotify-style signal: an artist/mood/language
  // the user actively looked for counts even before they press play.
  const searchTerms = [...new Set((input.searchHistory || []).map((q) => q.trim()).filter((q) => q.length >= 3))].slice(0, 8)
  const searchArtistKeys: string[] = []
  const knownArtists = CLUSTERS.flat()
  searchTerms.forEach((q, i) => {
    const decay = Math.pow(0.85, i)
    const qk = artistKey(q)
    const hit = knownArtists.find((name) => qk === artistKey(name) || qk.includes(artistKey(name)) || artistKey(name).includes(qk))
    if (hit) { addArtist(hit, 2.4 * decay); searchArtistKeys.push(artistKey(hit)) }
    for (const m of Object.keys(MOOD_WORDS) as Mood[]) if (MOOD_WORDS[m].test(q)) moods[m] = (moods[m] || 0) + 1.6 * decay
    if (/punjabi/i.test(q)) languages.punjabi += 2 * decay
    else if (/bhojpuri/i.test(q)) languages.bhojpuri += 2 * decay
    else if (/english/i.test(q)) languages.english += 2 * decay
    else if (/hindi|bollywood/i.test(q)) languages.hindi += 2 * decay
  })

  // Learned similarity: artists credited together / saved together in
  // the user's own library are similar FOR THIS USER, beyond the
  // curated clusters (Spotify's co-listening idea, on-device).
  const co: Record<string, number> = {}
  const coNames: Record<string, string> = {}
  const titleWords: Record<string, number> = {}
  const STOP = new Set(['the','and','for','you','mera','meri','tere','tera','hai','from','with','song','version'])
  const learnFrom = (t: Track, w: number) => {
    const credits = creditsOf(t)
    credits.slice(1).forEach((c) => {
      const k = artistKey(c)
      if (k.length >= 3) { co[k] = (co[k] || 0) + w; coNames[k] = c }
    })
    for (const word of normTitle(t.title).split(' ')) {
      if (word.length >= 3 && !STOP.has(word)) titleWords[word] = (titleWords[word] || 0) + w
    }
  }
  input.liked.slice(0, 250).forEach((t) => learnFrom(t, 1))
  input.recent.slice(0, 30).forEach((t) => learnFrom(t, 0.6))
  input.playlists.slice(0, 20).forEach((pl) => {
    const leads = [...new Set(pl.tracks.slice(0, 200).map((t) => leadArtist(t)))]
    leads.forEach((name) => {
      const k = artistKey(name)
      if (k.length >= 3 && !(k in weights)) { co[k] = (co[k] || 0) + 0.8; coNames[k] = name }
    })
    pl.tracks.slice(0, 20).forEach((t) => learnFrom(t, 0.3))
  })
  const coArtists = Object.entries(co)
    .filter(([k]) => !weights[k])
    .map(([key, weight]) => ({ key, weight, name: coNames[key] || key }))
    .sort((a, b) => b.weight - a.weight).slice(0, 8)

  // Completion vs skip: seconds-per-play near full length = loved;
  // many plays with a few seconds each = skipped, stop pushing them.
  const skippedArtists = new Set<string>()
  // Per-artist completion ratio for the behaviour component: mean of
  // listened-seconds-per-play / duration, weighted by plays.
  const completionSum: Record<string, number> = {}
  const artistCompletionPlays: Record<string, number> = {}
  const byId = new Map([...input.liked, ...input.recent].map((t) => [t.id, t]))
  for (const [id, st] of Object.entries(input.trackStats || {})) {
    const t = byId.get(id)
    if (!t || !st.plays) continue
    const perPlay = st.seconds / st.plays
    const ratio = t.duration > 0 ? perPlay / t.duration : 0
    const lead = artistKey(leadArtist(t))
    if (t.duration > 0) {
      completionSum[lead] = (completionSum[lead] || 0) + Math.min(1, ratio) * st.plays
      artistCompletionPlays[lead] = (artistCompletionPlays[lead] || 0) + st.plays
    }
    if (st.plays >= 3 && perPlay < 25) skippedArtists.add(lead)
  }
  // Complete +3 / replay +4 / early-skip -4, once per artist (deduped):
  // ten finished songs by one artist must not stack to +30.
  const signalled = new Set<string>()
  for (const [id, st] of Object.entries(input.trackStats || {})) {
    const t = byId.get(id)
    if (!t || !st.plays) continue
    const lead = artistKey(leadArtist(t))
    const perPlay = st.seconds / st.plays
    const ratio = t.duration > 0 ? perPlay / t.duration : 0
    if (ratio >= 0.8 && st.plays >= 2 && !signalled.has(`c:${lead}`)) {
      signalled.add(`c:${lead}`)
      addArtist(leadArtist(t), SIGNAL_WEIGHTS.complete)
    }
    if (st.plays >= 3 && ratio >= 0.5 && !signalled.has(`r:${lead}`)) {
      signalled.add(`r:${lead}`)
      addArtist(leadArtist(t), SIGNAL_WEIGHTS.replay)
    }
  }
  // Early-skip -4 is applied as a behaviour penalty in scoreCandidate
  // (skippedArtists), not by erasing affinity the user may still have.
  // Not-interested -10: track hard-excluded below; the artist penalty
  // decays with a 60-day half-life (floor 25% so old feedback still
  // counts a little) and caps at 20 however many songs were hidden.
  const notInterestedArtistPenalty: Record<string, number> = {}
  for (const e of input.notInterested || []) {
    const lead = artistKey(leadArtist(e.track))
    if (lead.length < 3) continue
    const ageDays = e.at ? Math.max(0, (Date.now() - e.at) / 86400000) : 0
    const decay = Math.max(0.25, Math.pow(0.5, ageDays / 60))
    notInterestedArtistPenalty[lead] = Math.min(
      20,
      (notInterestedArtistPenalty[lead] || 0) + Math.abs(SIGNAL_WEIGHTS.notInterested) * decay,
    )
  }
  const artistCompletion: Record<string, number> = {}
  for (const [key, plays] of Object.entries(artistCompletionPlays)) {
    if (plays > 0) artistCompletion[key] = (completionSum[key] || 0) / plays
  }

  const topArtists = Object.entries(weights)
    .map(([key, weight]) => ({ key, weight, name: names[key] || key }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12)

  const hasHistory =
    input.liked.length + input.recent.length + input.followedArtists.length +
      (input.tasteArtists?.length || 0) + searchTerms.length > 0 ||
    input.artistStats.some((s) => s.plays > 0)

  const seedTrack = input.recent[0] || input.liked[0] || null
  const seedTracks: Track[] = []
  for (const t of [...input.recent.slice(0, 8), ...input.liked.slice(0, 8)]) {
    if (seedTracks.some((x) => artistKey(leadArtist(x)) === artistKey(leadArtist(t)) || normTitle(x.title) === normTitle(t.title))) continue
    seedTracks.push(t)
    if (seedTracks.length >= 3) break
  }
  const onRepeatMap = new Map<string, Track>()
  for (const t of [...input.recent, ...input.liked]) if (!onRepeatMap.has(normTitle(t.title))) onRepeatMap.set(normTitle(t.title), t)
  const onRepeat = [...onRepeatMap.values()]
    .sort((a, b) => (input.trackPlays[b.id] || 0) - (input.trackPlays[a.id] || 0))
    .slice(0, 20)
  const topMood = ((Object.entries(moods) as [Mood, number][]).sort((a, b) => b[1] - a[1])[0]?.[0] || null)
  const topLanguage = ((Object.entries(languages) as [Language, number][]).sort((a, b) => b[1] - a[1])[0]?.[0] || 'hindi')
  // Fingerprint must move when ANY taste input meaningfully changes —
  // playlists/saved albums/stats used to be invisible, so adding a big
  // playlist or listening a lot never refreshed the bundle.
  const fingerprint = [
    topArtists.slice(0, 5).map((a) => a.key).join('|'),
    input.liked.length,
    input.recent[0]?.id || '',
    input.followedArtists.length,
    input.playlists.reduce((n, p) => n + p.tracks.length, 0),
    input.savedAlbums.length,
    Math.floor(input.artistStats.reduce((n, a) => n + (a.plays || 0), 0) / 10),
    searchTerms.slice(0, 3).join('|'),
    (input.notInterested?.length || 0),
    input.notInterested?.[0]?.track.id || '',
    (input.tasteArtists || []).join('|'),
  ].join('::')

  // --- Hybrid engine profile fields ---
  const coOccurrence = buildCoOccurrence(input)
  const recentArtistRecency: Record<string, number> = {}
  input.recent.slice(0, 60).forEach((t, i) => {
    const key = artistKey(leadArtist(t))
    if (!(key in recentArtistRecency)) recentArtistRecency[key] = Math.pow(0.92, i)
  })
  const durations = [...input.liked, ...input.recent]
    .map((t) => t.duration)
    .filter((d) => d >= 100 && d <= 900)
    .sort((a, b) => a - b)
  const typicalDuration = durations.length >= 3 ? durations[Math.floor(durations.length / 2)] : 0

  // Cold-start reweighting. `signals` counts meaningful taste evidence;
  // strength s saturates (1 - exp(-signals/18)) so the first likes move
  // the blend fast and a heavy listener is fully "established".
  //   guest (s=0):       C .40 / B .05 / U 0   / D .05 / P .50
  //   established (s=1): C .30 / B .30 / U .20 / D .10 / P .10 (PDF)
  const signals =
    input.liked.length +
    input.recent.length * 0.7 +
    input.followedArtists.length * 3 +
    (input.tasteArtists?.length || 0) * 2 +
    input.savedAlbums.length +
    Math.min(24, input.playlists.reduce((n, p) => n + p.tracks.length, 0) * 0.25) +
    Math.min(12, input.artistStats.reduce((n, a) => n + (a.plays || 0), 0) * 0.08) +
    searchTerms.length * 1.5
  const historyStrength = hasHistory ? 1 - Math.exp(-signals / 18) : 0
  const s = historyStrength
  const blendWeights: BlendWeights = {
    content: 0.4 - 0.1 * s,
    collaborative: 0.2 * s,
    behaviour: 0.05 + 0.25 * s,
    discovery: 0.05 + 0.05 * s,
    popularity: 0.5 - 0.4 * s,
  }
  // A CF matrix with no neighbours for the favourite artists (e.g. a
  // one-artist listener) would just tax every candidate equally; fold
  // its weight back into content instead of pretending it signalled.
  const cfUsable = topArtists.slice(0, 5).some((a) => coOccurrence[a.key])
  if (!cfUsable) {
    blendWeights.content += blendWeights.collaborative
    blendWeights.collaborative = 0
  }

  return {
    artistWeights: weights,
    artistNames: names,
    topArtists,
    languages,
    moods,
    likedIds: new Set(input.liked.map((t) => t.id)),
    likedTitles: new Set(input.liked.map((t) => normTitle(t.title))),
    playlistTitles: new Set(
      input.playlists.slice(0, 40).flatMap((p) => p.tracks.slice(0, 50).map((t) => normTitle(t.title))),
    ),
    recentIds: input.recent.map((t) => t.id),
    recentTitles: new Set(input.recent.slice(0, 12).map((t) => normTitle(t.title))),
    trackPlays: input.trackPlays,
    hasHistory,
    seedTrack,
    seedTracks,
    searchTerms,
    coArtists,
    titleWords,
    skippedArtists,
    onRepeat,
    topMood,
    topLanguage,
    fingerprint,
    notInterestedIds: new Set((input.notInterested || []).map((e) => e.track.id)),
    notInterestedTitles: new Set((input.notInterested || []).map((e) => normTitle(e.track.title))),
    notInterestedArtistPenalty,
    coOccurrence,
    artistCompletion,
    artistCompletionPlays,
    recentArtistRecency,
    searchArtistKeys,
    typicalDuration,
    historyStrength,
    blendWeights,
  }
}

// ------------------------------------------------------------ scoring ---

export interface RecoTrack {
  track: Track
  /**
   * Final hybrid score (~0-100): weighted blend of `breakdown` using
   * the profile's cold-start-reweighted blendWeights, minus small
   * quality guardrails (junk variant / missing artwork). Mix builders
   * may add row-specific boosts on top; `breakdown` stays the base
   * hybrid components so it always explains the underlying ranking.
   */
  score: number
  /** Component scores, each normalised 0-100 (see header comment). */
  breakdown: ScoreBreakdown
  reason: string
  /** 'taste' = from the user's own artists; 'explore' = new/trending. */
  kind: 'taste' | 'explore'
}

interface Candidate {
  track: Track
  /** Best (lowest) position across source pools — popularity proxy. */
  bestPos: number
  /** How many pools surfaced it — cross-pool popularity proxy. */
  pools: number
  source: string
  query?: string
}

const JUNK_TITLE = /\b(cover|karaoke|instrumental version|ringtone|status|whatsapp|slowed|sped up|bass boosted|8d audio|nightcore|reverb version|trending version|lofi version|remix)\b/i
const FRESH_TITLE = /\b(202[56]|new song|latest)\b/i

const clamp100 = (v: number) => Math.max(0, Math.min(100, v))
const round1 = (v: number) => Math.round(v * 10) / 10

/** Cosine CF similarity between two artist keys (matrix is pruned, so check both ways). */
const cfSimilarity = (profile: TasteProfile, a: string, b: string): number =>
  Math.max(profile.coOccurrence[a]?.[b] || 0, profile.coOccurrence[b]?.[a] || 0)

/**
 * Hybrid scoring: content + collaborative + behaviour, each 0-100,
 * blended with the profile's cold-start weights, plus popularity as a
 * small prior. See the file header for the weight schedule and the
 * on-device-CF honesty note.
 */
export function scoreCandidate(
  c: Candidate,
  profile: TasteProfile,
  opts: { seedArtistKey?: string; excludeTitles?: Set<string> } = {},
): RecoTrack | null {
  const t = c.track
  const titleKey = normTitle(t.title)
  if (!titleKey) return null
  // Hard filters: short clips, already liked, explicitly excluded.
  if (t.duration > 0 && t.duration < 100) return null
  if (profile.likedIds.has(t.id) || profile.likedTitles.has(titleKey)) return null
  // Explicit negative feedback always wins, in every row and radio.
  if (profile.notInterestedIds.has(t.id) || profile.notInterestedTitles.has(titleKey)) return null
  if (opts.excludeTitles?.has(titleKey)) return null

  const credits = creditsOf(t)
  const creditKeys = credits.map(artistKey)
  const leadKey = artistKey(leadArtist(t))
  const maxWeight = profile.topArtists[0]?.weight || 1
  const trackMoods = detectMoods(t)

  // ---------------------------------------------------------- content ---
  // Artist affinity (lead credit full, featured credits partial): 0-45.
  let affinity = 0
  let affinityName = ''
  credits.forEach((name, i) => {
    const w = (profile.artistWeights[creditKeys[i]] || 0) / maxWeight
    const v = i === 0 ? w : w * 0.5
    if (v > affinity) {
      affinity = v
      affinityName = name
    }
  })
  let content = affinity * 45

  // Curated cluster similarity to a top artist: 0-20, closer neighbours
  // in the cluster list and stronger top artists count more.
  let similarTo = ''
  let clusterPoints = 0
  if (profile.hasHistory) {
    for (const top of profile.topArtists.slice(0, 4)) {
      const idx = similarArtistsFor(top.name).findIndex((s) => artistKey(s) === leadKey)
      if (idx < 0) continue
      const closeness = Math.max(0.35, 1 - idx * 0.06)
      const points = 20 * closeness * (0.5 + 0.5 * (top.weight / maxWeight))
      if (points > clusterPoints) {
        clusterPoints = points
        similarTo = top.name
      }
    }
  }
  content += clusterPoints

  // Seed similarity (radio / "because you listened"): same artist 18,
  // cluster neighbour of the seed 12. Content, because it is about
  // what the track IS relative to the seed, not user behaviour.
  if (opts.seedArtistKey) {
    if (leadKey === opts.seedArtistKey) content += 18
    else if (similarArtistsFor(profile.artistNames[opts.seedArtistKey] || opts.seedArtistKey)
      .some((s) => artistKey(s) === leadKey)) content += 12
  }

  // Language fit: share of the user's listening in this language, 0-15
  // (neutral 7.5 for guests, who have no language signal yet).
  const lang = detectLanguage(t)
  const totalLang = Object.values(profile.languages).reduce((a, b) => a + b, 0)
  content += totalLang > 0 ? (profile.languages[lang] / totalLang) * 15 : 7.5

  // Mood fit: 0-10 by share of the user's mood profile this track hits
  // (neutral for guests).
  const totalMood = Object.values(profile.moods).reduce((a, b) => a + (b || 0), 0)
  const moodShare = totalMood > 0
    ? trackMoods.reduce((n, m) => n + (profile.moods[m] || 0), 0) / totalMood
    : 0
  content += totalMood > 0 ? Math.min(10, moodShare * 14) : trackMoods.length ? 5 : 2.5
  const topMood = profile.topMood

  // Liked title vocabulary (dil, raat, ...): 0-8.
  let wordScore = 0
  for (const word of titleKey.split(' ')) wordScore += Math.min(3, profile.titleWords[word] || 0)
  content += Math.min(8, wordScore)

  // Duration fit: 0-7, Gaussian around the user's typical track length
  // (neutral 3.5 when unknown). Listeners who finish 3-minute songs
  // rarely finish 9-minute ones, and vice versa.
  content += profile.typicalDuration > 0 && t.duration > 0
    ? 7 * Math.exp(-(((t.duration - profile.typicalDuration) / 110) ** 2))
    : 3.5
  content = clamp100(content)

  // ---------------------------------------------------- collaborative ---
  // Item-item CF: how strongly the candidate's artists co-occur with
  // the user's weighted top artists in implicit-feedback sessions.
  // 0.62 * best similarity + 0.38 * affinity-weighted mean, calibrated
  // x1.35 because raw cosines from small session counts run low.
  // Self-similarity is excluded: a favourite artist earns its place via
  // content affinity, CF is for the artists around them.
  let collaborative = 0
  if (profile.blendWeights.collaborative > 0 || opts.seedArtistKey) {
    const userArtists = profile.topArtists.slice(0, 8)
    creditKeys.forEach((key, i) => {
      const factor = i === 0 ? 1 : 0.6
      let bestSim = 0
      let weighted = 0
      let weightSum = 0
      for (const u of userArtists) {
        if (u.key === key) continue
        const sim = cfSimilarity(profile, key, u.key)
        const w = u.weight / maxWeight
        weighted += sim * w
        weightSum += w
        // Best link, discounted when it is only to a minor favourite.
        bestSim = Math.max(bestSim, sim * (0.5 + 0.5 * w))
      }
      const mean = weightSum > 0 ? weighted / weightSum : 0
      const raw = 0.62 * bestSim + 0.38 * mean
      collaborative = Math.max(collaborative, clamp100(raw * 1.35 * 100) * factor)
    })
    // Legacy coArtists signal folds into CF as a floor: it catches
    // co-credit/co-playlist artists the pruned matrix dropped.
    const coHit = profile.coArtists.find((x) => x.key === leadKey)
    if (coHit) collaborative = Math.max(collaborative, Math.min(55, 22 + coHit.weight * 7))
    // Radio: co-occurrence with the seed artist is CF evidence too.
    if (opts.seedArtistKey && leadKey !== opts.seedArtistKey) {
      collaborative = Math.max(collaborative, cfSimilarity(profile, leadKey, opts.seedArtistKey) * 85)
    }
  }

  // -------------------------------------------------------- behaviour ---
  // Neutral 50 baseline: no behaviour evidence is neither good nor bad.
  // Evidence moves it up (completion, recency, search intent, daypart)
  // or down (skips, repeats, already heard/saved).
  let behaviour = 50
  const completion = profile.artistCompletion[leadKey]
  // Early-skip (-4 signal) and not-interested (-10, decayed) artist
  // penalties, scaled into the 0-100 behaviour component.
  behaviour -= Math.min(40, (profile.notInterestedArtistPenalty[leadKey] || 0) * 2.5)
  if (profile.skippedArtists.has(leadKey)) behaviour -= 35
  else if (completion !== undefined) {
    const confidence = Math.min(1, (profile.artistCompletionPlays[leadKey] || 0) / 4)
    behaviour += (completion - 0.5) * 44 * confidence
  }
  // Artist heard recently (but this title not): warm, not stale.
  if (!profile.recentTitles.has(titleKey)) {
    behaviour += (profile.recentArtistRecency[leadKey] || 0) * 14
  }
  const plays = profile.trackPlays[t.id] || 0
  if (plays >= 5) behaviour -= 40
  else if (plays >= 3) behaviour -= 22
  else if (plays >= 1) behaviour -= 10
  if (profile.recentTitles.has(titleKey)) behaviour -= 50
  // Already saved in a playlist: known, not a discovery.
  if (profile.playlistTitles.has(titleKey)) behaviour -= 30
  // Search intent: actively looked for this artist / term.
  let searchHit = false
  if (profile.searchArtistKeys.includes(leadKey)) {
    behaviour += 18
    searchHit = true
  } else if (c.source === 'search') {
    behaviour += 10
    searchHit = true
  } else if (profile.searchTerms.some((q) => q.length >= 4 && `${t.title} ${t.artist}`.toLowerCase().includes(q.toLowerCase()))) {
    behaviour += 6
    searchHit = true
  }
  // Time-of-day context (Spotify daypart): night = chill/romantic,
  // morning = energetic/devotional, evening = party/romantic.
  const hour = new Date().getHours()
  const daypart: Mood[] = hour < 6 ? ['chill', 'sad'] : hour < 11 ? ['energetic', 'devotional']
    : hour < 17 ? ['energetic', 'party'] : hour < 22 ? ['party', 'romantic'] : ['chill', 'romantic']
  if (trackMoods.some((m) => daypart.includes(m))) behaviour += 10
  behaviour = clamp100(behaviour)

  // ------------------------------------------------------- popularity ---
  // Small prior only: early pool position + surfaced by several pools
  // + fresh/trending source. Weight is 0.50 for guests (nothing else
  // to go on) and 0.05 once taste is established.
  let popularity =
    Math.max(0, 1 - c.bestPos / 18) * 60 +
    Math.min(1, (c.pools - 1) / 3) * 25
  if (FRESH_TITLE.test(t.title)) popularity += 8
  if (c.source === 'trending' || c.source === 'new') popularity += 10
  popularity = clamp100(popularity)

  // -------------------------------------------------------- discovery ---
  // Novelty near taste, not randomness: an unfamiliar, unplayed artist
  // found deeper in the pools scores high only when cluster/CF links
  // tie them to the user's taste. Favourite-artist repeats score low.
  let discovery = 0
  discovery += affinity === 0 ? 28 : affinity < 0.25 ? 16 : affinity < 0.6 ? 8 : 3
  discovery += (1 - (profile.recentArtistRecency[leadKey] || 0)) * 10
  discovery += plays === 0 ? 12 : plays === 1 ? 5 : 0
  discovery += c.bestPos >= 6 ? 12 : c.bestPos >= 3 ? 8 : 2
  discovery += c.pools <= 1 ? 8 : c.pools === 2 ? 4 : 0
  if (clusterPoints > 0 || collaborative >= 20) discovery += 10
  if (FRESH_TITLE.test(t.title)) discovery += 4
  if (profile.notInterestedArtistPenalty[leadKey]) discovery -= 25
  discovery = clamp100(discovery)

  // ------------------------------------------------------------ blend ---
  const w = profile.blendWeights
  let score =
    w.content * content +
    w.collaborative * collaborative +
    w.behaviour * behaviour +
    w.discovery * discovery +
    w.popularity * popularity
  // Quality guardrails, outside the blend: junk variants and missing
  // artwork are catalog problems, not taste signals.
  if (JUNK_TITLE.test(cleanTitle(t.title))) score -= 14
  if (!t.artwork) score -= 3

  // Reason reflects the dominant component where sensible, keeping the
  // existing strings Home chips and mix filters already rely on.
  const kind: 'taste' | 'explore' = affinity > 0.04 ? 'taste' : 'explore'
  let reason = ''
  if (affinity > 0.04) {
    reason = `Because you like ${affinityName}`
  } else if (collaborative >= 28 && w.collaborative * collaborative >= w.content * content * 0.8) {
    reason = 'Fans of your favourites play this'
  } else if (similarTo) {
    reason = `Similar to ${similarTo}`
  }
  if (searchHit && c.source === 'search' && c.query && (!reason || reason.startsWith('Similar'))) {
    reason = `From your search for ${c.query}`
  }
  if (!reason && topMood && trackMoods.includes(topMood)) reason = `Your ${topMood} vibe`
  if (!reason) {
    reason = c.source === 'trending' ? 'Trending now' : c.source === 'new' ? 'New release pick' : 'New for you'
  }
  return {
    track: t,
    score,
    breakdown: {
      content: round1(content),
      collaborative: round1(collaborative),
      behaviour: round1(behaviour),
      discovery: round1(discovery),
      popularity: round1(popularity),
    },
    reason,
    kind,
  }
}

/** Greedy diversity pick: artist caps + 70% taste / 30% exploration. */
export function selectDiverse(
  scored: RecoTrack[],
  count: number,
  opts: { maxPerArtist?: number; exploreRatio?: number; usedTitles?: Set<string> } = {},
): RecoTrack[] {
  const maxPerArtist = opts.maxPerArtist ?? 2
  const exploreTarget = Math.round(count * (opts.exploreRatio ?? 0.3))
  const sorted = [...scored].sort((a, b) => b.score - a.score)
  const picked: RecoTrack[] = []
  const perArtist: Record<string, number> = {}
  const seenTitles = new Set<string>(opts.usedTitles || [])
  let explorePicked = 0

  const tryPick = (r: RecoTrack, respectMix: boolean): boolean => {
    const titleKey = normTitle(r.track.title)
    if (seenTitles.has(titleKey)) return false
    if (picked.some((x) => sameSong(x.track, r.track))) return false
    const lead = artistKey(leadArtist(r.track))
    if ((perArtist[lead] || 0) >= maxPerArtist) return false
    if (respectMix) {
      if (r.kind === 'explore' && explorePicked >= exploreTarget) return false
      if (r.kind === 'taste' && picked.length - explorePicked >= count - exploreTarget) return false
    }
    picked.push(r)
    seenTitles.add(titleKey)
    perArtist[lead] = (perArtist[lead] || 0) + 1
    if (r.kind === 'explore') explorePicked++
    return true
  }

  // MMR (maximal marginal relevance) ranking: each next pick maximises
  // score minus redundancy with what's already picked (same artist,
  // language, mood, artwork), so a row is relevant AND varied instead
  // of ten near-identical songs. lambda 0.82 keeps relevance dominant.
  const redundancy = (r: RecoTrack) => {
    if (!picked.length) return 0
    const lead = artistKey(leadArtist(r.track))
    const lang = detectLanguage(r.track)
    const moods = detectMoods(r.track)
    let red = 0
    for (const x of picked) {
      if (artistKey(leadArtist(x.track)) === lead) red += 26
      if (detectLanguage(x.track) === lang) red += 4
      if (moods.some((m) => detectMoods(x.track).includes(m))) red += 5
      if (r.track.artwork && x.track.artwork === r.track.artwork) red += 18
    }
    return Math.min(60, red / Math.sqrt(picked.length))
  }
  const pool = sorted.slice(0, Math.max(count * 6, 60))
  while (picked.length < count && pool.length) {
    let bestIdx = -1; let bestVal = -Infinity
    pool.forEach((r, i) => {
      const val = 0.82 * r.score - 0.18 * redundancy(r) * 2.2
      if (val > bestVal) { bestVal = val; bestIdx = i }
    })
    if (bestIdx < 0) break
    const [r] = pool.splice(bestIdx, 1)
    tryPick(r, true)
  }
  // Fill any gaps (e.g. not enough exploration candidates) ignoring mix.
  for (const r of sorted) {
    if (picked.length >= count) break
    if (!picked.includes(r)) tryPick(r, false)
  }
  // Last resort: relax the artist cap so rows never come back thin.
  for (const r of sorted) {
    if (picked.length >= count) break
    const titleKey = normTitle(r.track.title)
    if (seenTitles.has(titleKey) || picked.includes(r)) continue
    if (picked.some((x) => sameSong(x.track, r.track))) continue
    picked.push(r)
    seenTitles.add(titleKey)
  }
  return interleaveArtists(picked)
}

/** Reorder so the same lead artist never plays back-to-back if avoidable. */
function interleaveArtists(list: RecoTrack[]): RecoTrack[] {
  const out: RecoTrack[] = []
  const rest = [...list]
  while (rest.length) {
    const prevLead = out.length ? artistKey(leadArtist(out[out.length - 1].track)) : ''
    let idx = rest.findIndex((r) => artistKey(leadArtist(r.track)) !== prevLead)
    if (idx < 0) idx = 0
    out.push(rest.splice(idx, 1)[0])
  }
  return out
}

// ------------------------------------------------------------- fetching ---

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))])

interface Pool {
  source: string
  query: string
  tracks: Track[]
}

/** Limited parallel seed searches; a slow pool never blocks the rest. */
async function fetchPools(queries: { q: string; source: string }[]): Promise<Pool[]> {
  const seen = new Set<string>()
  const unique = queries.filter(({ q }) => {
    const k = q.toLowerCase()
    if (!q.trim() || seen.has(k)) return false
    seen.add(k)
    return true
  }).slice(0, typeof document !== 'undefined' && document.documentElement.dataset.perf === 'lite' ? 6 : 10)
  const results = await Promise.all(
    unique.map(async ({ q, source }) => ({
      source,
      query: q,
      tracks: await withTimeout(searchTracks(q), 6500, [] as Track[]),
    })),
  )
  return results.filter((p) => p.tracks.length)
}

function toCandidates(pools: Pool[]): Candidate[] {
  const map = new Map<string, Candidate>()
  for (const pool of pools) {
    pool.tracks.forEach((track, pos) => {
      const key = songKey(track)
      if (!key) return
      // Key-only merge: sameSong scan over all candidates was O(n^2)
      // with regex norm per pair — main-thread freeze on phones.
      const existing = map.get(key)
      if (existing) {
        existing.pools++
        existing.bestPos = Math.min(existing.bestPos, pos)
        // Merge copies so the canonical full duration (and artwork)
        // survives whichever copy arrived first.
        existing.track = mergeTrackCopies(existing.track, track)
      } else {
        map.set(key, { track, bestPos: pos, pools: 1, source: pool.source, query: pool.query })
      }
    })
  }
  return [...map.values()]
}

const scoreAll = (
  pools: Pool[],
  profile: TasteProfile,
  opts: { seedArtistKey?: string; excludeTitles?: Set<string> } = {},
): RecoTrack[] =>
  toCandidates(pools)
    .map((c) => scoreCandidate(c, profile, opts))
    .filter((r): r is RecoTrack => r !== null)

// Deterministic RNG so the Daily Mix is stable within a day.
function seededRng(seedText: string) {
  let h = 2166136261
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// --------------------------------------------------------------- bundle ---

export interface RecoMix {
  id: string
  title: string
  subtitle: string
  tracks: RecoTrack[]
  accent: string
}

export interface RecoBundle {
  personalized: boolean
  madeForYou: RecoTrack[]
  becauseYouListened: { seed: Track; tracks: RecoTrack[] } | null
  becauseRows: { seed: Track; tracks: RecoTrack[] }[]
  moreLikeFavourites: RecoTrack[]
  dailyMix: RecoTrack[]
  dailyLabel: string
  dailyMixes: RecoMix[]
  /** Lesser-known, taste-adjacent picks (low popularity, high discovery). */
  hiddenGems: RecoTrack[]
  /** Most-played songs lately (real play counts, >=2 plays). */
  heavyRotation: RecoTrack[]
  discoverWeekly: RecoMix | null
  releaseRadar: RecoMix | null
  onRepeat: RecoMix | null
  topArtistName: string | null
}

let bundleCache: { key: string; at: number; bundle: RecoBundle } | null = null
let bundleInflight: { key: string; promise: Promise<RecoBundle> } | null = null
const BUNDLE_TTL = 10 * 60 * 1000
const BUNDLE_STORAGE_KEY = 'vibeify-reco-cache-v1'

/** Strip anything the listener has since liked/hidden from a stale bundle. */
function filterBundle(bundle: RecoBundle, profile: TasteProfile): RecoBundle {
  const keep = (r: RecoTrack) => {
    const key = normTitle(r.track.title)
    // Cached bundles from before the preview ban may still carry
    // preview-only tracks; they must not be visible anywhere.
    return !isPreviewOnlyTrack(r.track) && !isUnresolvableTrack(r.track) &&
      !profile.notInterestedIds.has(r.track.id) && !profile.notInterestedTitles.has(key)
  }
  const mix = (m: RecoMix | null): RecoMix | null => {
    if (!m) return null
    const tracks = m.tracks.filter(keep)
    return tracks.length >= 6 ? { ...m, tracks } : null
  }
  const because = bundle.becauseRows
    .map((row) => ({ ...row, tracks: row.tracks.filter(keep) }))
    .filter((row) => row.tracks.length >= 4)
  return {
    ...bundle,
    madeForYou: bundle.madeForYou.filter(keep),
    becauseRows: because,
    becauseYouListened: because[0] || null,
    moreLikeFavourites: bundle.moreLikeFavourites.filter(keep),
    hiddenGems: (bundle.hiddenGems || []).filter(keep),
    heavyRotation: (bundle.heavyRotation || []).filter(keep),
    dailyMix: bundle.dailyMix.filter(keep),
    dailyMixes: bundle.dailyMixes.map(mix).filter((m): m is RecoMix => m !== null),
    discoverWeekly: mix(bundle.discoverWeekly),
    releaseRadar: mix(bundle.releaseRadar),
  }
}

// Parse cache: getCachedBundle runs during render, and re-parsing a
// ~200KB bundle JSON on every Home render (whenever the fingerprint
// had moved) was pure main-thread waste. Identical raw string =
// identical parsed bundle.
let storedBundleCache: { raw: string; value: { key: string; at: number; bundle: RecoBundle } | null } | null = null
function readStoredBundle(): { key: string; at: number; bundle: RecoBundle } | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(BUNDLE_STORAGE_KEY)
    if (!raw) { storedBundleCache = null; return null }
    if (storedBundleCache?.raw === raw) return storedBundleCache.value
    const parsed = JSON.parse(raw) as { key?: string; at?: number; bundle?: RecoBundle }
    const value = !parsed.key || !parsed.bundle || !Array.isArray(parsed.bundle.madeForYou)
      ? null
      : { key: parsed.key, at: parsed.at || 0, bundle: parsed.bundle }
    storedBundleCache = { raw, value }
    return value
  } catch {
    return null
  }
}

/** Cached bundle for instant revisit; stale entries refresh in background. */
export function getCachedBundle(profile: TasteProfile): RecoBundle | null {
  const key = `${profile.fingerprint}::${dayKey()}`
  if (bundleCache?.key === key) return bundleCache.bundle
  const stored = readStoredBundle()
  if (stored?.key === key) {
    bundleCache = stored
    return filterBundle(stored.bundle, profile)
  }
  return null
}

export function fetchRecommendations(profile: TasteProfile): Promise<RecoBundle> {
  const key = `${profile.fingerprint}::${dayKey()}`
  if (bundleCache?.key === key && Date.now() - bundleCache.at < BUNDLE_TTL) {
    return Promise.resolve(bundleCache.bundle)
  }
  if (bundleInflight?.key === key) return bundleInflight.promise
  const promise = buildBundle(profile)
    .then((bundle) => {
      // Cached fallback: every pool failed/empty -> serve the last good
      // bundle from this device (filtered for new feedback) instead of
      // blank rows. Only a bundle with real picks replaces the cache.
      if (!bundle.madeForYou.length) {
        const stored = readStoredBundle()
        if (stored?.bundle.madeForYou.length) return filterBundle(stored.bundle, profile)
        return bundle
      }
      bundleCache = { key, at: Date.now(), bundle }
      try {
        localStorage.setItem(BUNDLE_STORAGE_KEY, JSON.stringify(bundleCache))
      } catch {
        /* storage full/blocked: memory cache still serves this session */
      }
      return bundle
    })
    .catch((err) => {
      const stored = readStoredBundle()
      if (stored?.bundle.madeForYou.length) return filterBundle(stored.bundle, profile)
      throw err
    })
    .finally(() => {
      if (bundleInflight?.key === key) bundleInflight = null
    })
  bundleInflight = { key, promise }
  return promise
}

const yieldMain = () => new Promise<void>((resolve) => {
  const sched = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  if (sched?.yield) void sched.yield().then(resolve)
  else setTimeout(resolve, 0)
})

async function buildBundle(profile: TasteProfile): Promise<RecoBundle> {
  const top = profile.topArtists
  const topLang = (Object.entries(profile.languages) as [Language, number][])
    .sort((a, b) => b[1] - a[1])[0]?.[0] || 'hindi'
  const topMood = (Object.entries(profile.moods) as [Mood, number][])
    .sort((a, b) => b[1] - a[1])[0]?.[0]

  const queries: { q: string; source: string }[] = []
  // Freshness rotation: a different exploration lane each weekday, so
  // mixes feel new daily instead of the same screen every visit.
  const FRESH_LANES = ['new releases hindi', 'viral songs india', 'trending reels songs', 'new punjabi songs', 'bollywood new songs', 'english trending songs', 'lofi hindi songs']
  const freshLane = FRESH_LANES[new Date().getDay() % FRESH_LANES.length]
  const langRanked = (Object.entries(profile.languages) as [Language, number][]).sort((a,b)=>b[1]-a[1])
  const moodRanked = (Object.entries(profile.moods) as [Mood, number][]).sort((a,b)=>b[1]-a[1])
  if (profile.hasHistory && top.length) {
    queries.push({ q: top[0].name, source: 'taste' })
    if (top[1]) queries.push({ q: top[1].name, source: 'taste' })
    // Rotate 3rd/4th favourite by day: deeper taste without stale rows.
    const rotate = top.slice(2, 6)
    if (rotate.length) queries.push({ q: rotate[new Date().getDate() % rotate.length].name, source: 'taste' })
    profile.searchTerms.slice(0, 2).forEach((q) => queries.push({ q, source: 'search' }))
    // Similar artists of the top two = exploration seeds.
    const sims = [
      ...similarArtistsFor(top[0].name).slice(0, 2),
      ...(top[1] ? similarArtistsFor(top[1].name).slice(0, 1) : []),
    ]
    sims.forEach((name) => queries.push({ q: name, source: 'similar' }))
    profile.coArtists.slice(0, 2).forEach((c) => queries.push({ q: c.name, source: 'similar' }))
    if (topMood) queries.push({ q: MOOD_QUERY[topMood], source: 'mood' })
    if (moodRanked[1]) queries.push({ q: MOOD_QUERY[moodRanked[1][0]], source: 'mood' })
    queries.push({ q: `${top[0].name} ${topMood || 'romantic'} songs`, source: 'taste' })
    queries.push({ q: LANGUAGE_QUERY[topLang], source: 'trending' })
    if (langRanked[1] && langRanked[1][1] > 0) queries.push({ q: LANGUAGE_QUERY[langRanked[1][0]], source: 'trending' })
    queries.push({ q: `new ${top[0].name} songs`, source: 'new' })
    queries.push({ q: freshLane, source: 'new' })
  } else {
    // Guest / no history: smart trending mix across the big lanes.
    queries.push(
      { q: 'trending hindi songs', source: 'trending' },
      { q: 'punjabi hits', source: 'trending' },
      { q: 'romantic hindi songs', source: 'mood' },
      { q: 'new hindi songs 2026', source: 'new' },
      { q: 'bollywood hits', source: 'trending' },
      { q: 'arijit singh', source: 'taste' },
      { q: freshLane, source: 'new' },
      ...profile.searchTerms.slice(0, 2).map((q) => ({ q, source: 'search' })),
    )
  }

  const pools = await fetchPools(queries)
  await yieldMain() // scoring must not queue button presses behind it
  const scored = scoreAll(pools, profile)
  await yieldMain()
  const used = new Set<string>()
  // "Because you listened to X" seeds are row HEADINGS on Home: if a
  // seed also lands in Made For You / Quick Picks / Continue, the same
  // song visibly appears twice (live audit: Tum Hi Ho in five places).
  // Claim seed titles before any row is taken.
  for (const seed of profile.seedTracks) used.add(normTitle(seed.title))
  const take = (list: RecoTrack[], n: number, maxPerArtist = 2) => {
    const picked = selectDiverse(list, n, { maxPerArtist, usedTitles: used })
    picked.forEach((r) => used.add(normTitle(r.track.title)))
    return picked
  }

  const madeForYou = take(scored, 14)

  // "Because you listened to X" — seed artist + similar, fresh titles.
  let becauseYouListened: RecoBundle['becauseYouListened'] = null
  if (profile.seedTrack) {
    const seed = profile.seedTrack
    const seedKey = artistKey(leadArtist(seed))
    const seedScored = scoreAll(pools, profile, {
      seedArtistKey: seedKey,
      excludeTitles: new Set([normTitle(seed.title)]),
    }).map((r) => ({
      ...r,
      reason: `Because you listened to ${cleanTitle(seed.title)}`,
    }))
    const tracks = take(seedScored, 12)
    if (tracks.length >= 4) becauseYouListened = { seed, tracks }
  }

  // "More like your favourites" — similar-artist leaning exploration.
  const favScored = scored
    .filter((r) => r.reason.startsWith('Similar to') || r.kind === 'explore')
    .map((r) => ({ ...r, score: r.score + (r.reason.startsWith('Similar to') ? 10 : 0) }))
  const moreLikeFavourites = profile.hasHistory ? take(favScored, 12) : []

  // Hidden Gems: explore-kind candidates the charts have not pushed to
  // the top (low popularity prior) but discovery/content tie to taste.
  // "Hidden" is relative to the catalog pools — the API exposes no
  // global play counts, so no stronger claim is made in the UI copy.
  const gemPool = scored
    .filter((r) => r.kind === 'explore' && r.breakdown.discovery >= 55)
    .map((r) => ({
      ...r,
      score: r.score + r.breakdown.discovery * 0.25 - r.breakdown.popularity * 0.15,
      reason: 'Hidden gem · new for you',
    }))
    .sort((a, b) => b.score - a.score)
  let hiddenGems = take(gemPool.filter((r) => r.breakdown.popularity <= 55), 12)
  if (hiddenGems.length < 4) {
    hiddenGems = [...hiddenGems, ...take(gemPool.filter((r) => r.breakdown.popularity > 55 && r.breakdown.popularity <= 75), 12 - hiddenGems.length)]
  }

  // Your Heavy Rotation: the listener's own most-played songs (real
  // on-device play counts). Bypasses scoreCandidate like On Repeat —
  // liked/heard exclusion would empty the very row that celebrates them.
  // Heavy Rotation joins the same cross-row claim as every other row:
  // it used to bypass `used`, so a most-played song could headline
  // Made For You, a Because row AND Heavy Rotation in one bundle.
  const heavyRotation: RecoTrack[] = profile.onRepeat
    .filter((t) => (profile.trackPlays[t.id] || 0) >= 2 && !used.has(normTitle(t.title)))
    .slice(0, 14)
    .map((track) => ({
      track,
      score: 0,
      reason: `${profile.trackPlays[track.id]} plays`,
      kind: 'taste' as const,
      breakdown: { content: 0, collaborative: 0, behaviour: 100, discovery: 0, popularity: 0 },
    }))
  heavyRotation.forEach((r) => used.add(normTitle(r.track.title)))

  // Daily Mix — seeded by date + taste so it refreshes daily, stable today.
  const rng = seededRng(`${dayKey()}::${profile.fingerprint}`)
  const dailyScored = scored.map((r) => ({ ...r, score: r.score + rng() * 18 }))
  const dailyMix = take(dailyScored, 20, 3) // shared `used`: no cross-row repeats
  const dailyArtists = [...new Set(dailyMix.map((r) => leadArtist(r.track)))].slice(0, 3)
  const dailyLabel = dailyArtists.length
    ? `${dailyArtists.join(', ')} & more, picked for your taste`
    : 'A fresh mix for today'

  // Extra "Because you listened" rows for other recent seeds (Spotify
  // stacks several of these); shared `used` keeps rows from repeating.
  const becauseRows: RecoBundle['becauseRows'] = becauseYouListened ? [becauseYouListened] : []
  for (const seed of profile.seedTracks.slice(1)) {
    const seedScored = scoreAll(pools, profile, {
      seedArtistKey: artistKey(leadArtist(seed)),
      excludeTitles: new Set([normTitle(seed.title)]),
    }).map((r) => ({ ...r, reason: `Because you listened to ${cleanTitle(seed.title)}` }))
    const tracks = take(seedScored, 12)
    if (tracks.length >= 4) becauseRows.push({ seed, tracks })
  }

  // Spotify-style named mixes, all from the same scored pool (no extra
  // searches): Daily Mix 01-04 by artist lane, Discover Weekly (explore-
  // heavy, stable for the week), Release Radar (fresh + favourite artists).
  const accents = ['#3454A1', '#7c3aed', '#0e7490', '#b45309', '#be185d', '#15803d']
  const mixUse: Record<string, number> = {}
  const mixFrom = (id: string, title: string, list: RecoTrack[], n: number, accent: string, exploreRatio = 0.3): RecoMix | null => {
    // A song may headline at most ~2 mixes; beyond that it is heavily
    // penalised so Daily/Discover/Radar stop showing the same screen.
    // Hard exclusion, not just a penalty: a song already shown in a
    // Home row or another mix must not headline this mix too (the
    // same song was appearing in 4-5 mixes). Only if that would
    // leave the mix too thin do we fall back to penalised picks.
    const excluded = new Set([...used, ...Object.keys(mixUse)])
    let tracks = selectDiverse(list, n, { maxPerArtist: 3, exploreRatio, usedTitles: excluded })
    if (tracks.length < 6) {
      const penalised = list.map((r) => ({ ...r, score: r.score - (mixUse[songKey(r.track)] || 0) * 16 - (used.has(normTitle(r.track.title)) ? 22 : 0) }))
      tracks = selectDiverse(penalised, n, { maxPerArtist: 3, exploreRatio })
    }
    tracks.forEach((r) => { mixUse[songKey(r.track)] = (mixUse[songKey(r.track)] || 0) + 1 })
    if (tracks.length < 6) return null
    const artists = [...new Set(tracks.map((r) => leadArtist(r.track)))].slice(0, 3)
    return { id, title, subtitle: `${artists.join(', ')} and more`, tracks, accent }
  }
  const dailyMixes: RecoMix[] = []
  const laneSeeds = profile.hasHistory && top.length
    ? top.slice(0, 4).map((a) => a.name)
    : ['Arijit Singh', 'Diljit Dosanjh', 'Shreya Ghoshal', 'Ed Sheeran']
  laneSeeds.forEach((name, i) => {
    const sims = new Set(similarArtistsFor(name).map(artistKey))
    const lane = scored.map((r) => {
      const lead = artistKey(leadArtist(r.track))
      const boost = lead === artistKey(name) ? 34 : sims.has(lead) ? 20 : 0
      return { ...r, score: r.score + boost + rng() * 10, reason: boost ? `Daily Mix · ${name} lane` : r.reason }
    })
    const mix = mixFrom(`daily-${i + 1}`, `Daily Mix 0${i + 1}`, lane, 20, accents[i % accents.length])
    if (mix) dailyMixes.push(mix)
  })
  const weekKey = `${dayKey().slice(0, 4)}-w${Math.floor((Date.now() / 86400000) / 7)}`
  const weekRng = seededRng(`${weekKey}::${profile.fingerprint}`)
  const discoverWeekly = mixFrom('discover-weekly', 'Discover Weekly',
    scored.map((r) => ({ ...r, score: r.score + weekRng() * 22 + (r.kind === 'explore' ? 14 : 0), reason: r.kind === 'explore' ? 'Discover Weekly · new for you' : r.reason })),
    25, accents[4], 0.7)
  const releaseRadar = mixFrom('release-radar', 'Release Radar',
    scored.map((r) => ({ ...r, score: r.score + (FRESH_TITLE.test(r.track.title) ? 18 : 0) + (r.reason.startsWith('Because you like') ? 10 : 0), reason: 'Release Radar · fresh pick' })),
    20, accents[5], 0.4)
  const onRepeat: RecoMix | null = profile.onRepeat.length >= 6 ? {
    id: 'on-repeat', title: 'On Repeat',
    subtitle: 'Songs you cannot stop playing',
    tracks: profile.onRepeat.map((track) => ({
      track, score: 0, reason: 'On repeat', kind: 'taste' as const,
      breakdown: { content: 0, collaborative: 0, behaviour: 100, discovery: 0, popularity: 0 },
    })),
    accent: accents[1],
  } : null

  return {
    personalized: profile.hasHistory,
    madeForYou,
    becauseYouListened,
    becauseRows,
    moreLikeFavourites,
    dailyMixes,
    hiddenGems,
    heavyRotation,
    discoverWeekly,
    releaseRadar,
    onRepeat,
    dailyMix,
    dailyLabel,
    topArtistName: top[0]?.name || null,
  }
}


/**
 * ListenBrainz similar-artist pools (real listening data, no key):
 * neighbours the curated clusters do not already cover, fetched in
 * parallel with the curated pools and capped at 1.8 s so radio never
 * waits on it. Cached 7 days in the http layer, so repeat radio for
 * the same artist is free. Any failure = curated clusters only.
 */
async function listenBrainzPools(
  name: string,
  alreadyQueried: string[],
): Promise<Pool[]> {
  const neighbours = await withTimeout(listenBrainzSimilarArtists(name, 12), 1800, [] as string[])
  const covered = new Set(alreadyQueried.map(artistKey))
  const fresh = neighbours.filter((n) => !covered.has(artistKey(n))).slice(0, 2)
  if (!fresh.length) return []
  return fetchPools(fresh.map((q) => ({ q, source: 'similar' })))
}

// ---------------------------------------------------------------- radio ---

/**
 * Radio / autoplay-next: similar to the seed track AND the user's taste,
 * instead of a plain artist search. Used by services/radio.ts.
 */
export async function recommendForSeed(
  seed: Track,
  profile: TasteProfile,
  exclude: Track[] = [],
  count = 20,
): Promise<Track[]> {
  const artist = leadArtist(seed)
  const sims = similarArtistsFor(artist).slice(0, 3)
  const lang = detectLanguage(seed)
  const mood = detectMoods(seed)[0]
  const queries = [
    { q: artist, source: 'taste' },
    ...sims.map((name) => ({ q: name, source: 'similar' })),
    ...(mood ? [{ q: MOOD_QUERY[mood], source: 'mood' }] : [{ q: LANGUAGE_QUERY[lang], source: 'trending' }]),
    ...(profile.topArtists[0] && artistKey(profile.topArtists[0].name) !== artistKey(artist)
      ? [{ q: profile.topArtists[0].name, source: 'taste' }]
      : []),
  ]
  const [curatedPools, lbPools] = await Promise.all([
    fetchPools(queries),
    listenBrainzPools(artist, [artist, ...sims]),
  ])
  let pools = [...curatedPools, ...lbPools]
  if (!pools.length) {
    // Every seed search failed/empty — one broad lane retry so autoplay
    // does not just stop; still real catalog results, scored the same.
    pools = await fetchPools([{ q: LANGUAGE_QUERY[lang], source: 'trending' }])
  }
  const excludeTitles = new Set([seed, ...exclude].map((t) => normTitle(t.title)))
  const scored = scoreAll(pools, profile, {
    seedArtistKey: artistKey(artist),
    excludeTitles,
  })
  const picked = selectDiverse(scored, count, { maxPerArtist: 3, exploreRatio: 0.35 })
  return dedupe(picked.map((r) => r.track)).slice(0, count)
}

export async function recommendForArtist(
  name: string,
  profile: TasteProfile,
  count = 25,
): Promise<Track[]> {
  const sims = similarArtistsFor(name).slice(0, 3)
  const [curatedPools, lbPools] = await Promise.all([
    fetchPools([
      { q: name, source: 'taste' },
      { q: `best of ${name}`, source: 'taste' },
      ...sims.map((s) => ({ q: s, source: 'similar' })),
    ]),
    listenBrainzPools(name, [name, ...sims]),
  ])
  const pools = [...curatedPools, ...lbPools]
  const scored = scoreAll(pools, profile, { seedArtistKey: artistKey(name) })
  // Artist radio stays artist-led: boost the seed artist's own tracks.
  const boosted = scored.map((r) =>
    artistKey(leadArtist(r.track)) === artistKey(name) ? { ...r, score: r.score + 14 } : r,
  )
  return selectDiverse(boosted, count, { maxPerArtist: 6, exploreRatio: 0.3 }).map((r) => r.track)
}
