import type { Album, Playlist, Track } from '../types'
import { cleanTitle, dedupe, leadArtist, normTitle, sameSong, songKey } from '../utils/format'
import { searchTracks } from './api/saavn'

/**
 * VIBEIFY recommendation engine — fully client-side.
 *
 * The catalog API only offers /api/search + /api/stream, so taste is
 * modelled locally (liked / recent / stats / follows / playlists),
 * candidates come from a small set of parallel seed searches, and every
 * candidate is scored, deduped and diversity-filtered here. Nothing is
 * invented: every recommended track is a real search result.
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
}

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

  input.liked.forEach((t) => addTrack(t, 3))
  input.recent.forEach((t, i) => addTrack(t, 2.6 * Math.pow(0.93, i)))
  input.followedArtists.forEach((name) => addArtist(name, 4))
  input.savedAlbums.forEach((a) => addArtist(a.artist, 2))
  // Playlists: real taste, but capped per artist so one big playlist
  // cannot drown out likes/recent.
  const playlistPerArtist: Record<string, number> = {}
  for (const p of input.playlists) {
    for (const t of p.tracks) {
      const lead = artistKey(leadArtist(t))
      if ((playlistPerArtist[lead] || 0) >= 4) continue
      playlistPerArtist[lead] = (playlistPerArtist[lead] || 0) + 1
      addTrack(t, 1.1)
    }
  }
  for (const s of input.artistStats) {
    addArtist(s.name, Math.min(8, 1.6 * Math.log1p(Math.max(0, s.plays || 0)) + Math.max(0, s.seconds || 0) / 900))
  }

  // Search intent is a strong Spotify-style signal: an artist/mood/language
  // the user actively looked for counts even before they press play.
  const searchTerms = [...new Set((input.searchHistory || []).map((q) => q.trim()).filter((q) => q.length >= 3))].slice(0, 8)
  const knownArtists = CLUSTERS.flat()
  searchTerms.forEach((q, i) => {
    const decay = Math.pow(0.85, i)
    const qk = artistKey(q)
    const hit = knownArtists.find((name) => qk === artistKey(name) || qk.includes(artistKey(name)) || artistKey(name).includes(qk))
    if (hit) addArtist(hit, 2.4 * decay)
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
  input.liked.forEach((t) => learnFrom(t, 1))
  input.recent.slice(0, 30).forEach((t) => learnFrom(t, 0.6))
  input.playlists.forEach((pl) => {
    const leads = [...new Set(pl.tracks.map((t) => leadArtist(t)))]
    leads.forEach((name) => {
      const k = artistKey(name)
      if (k.length >= 3 && !(k in weights)) { co[k] = (co[k] || 0) + 0.8; coNames[k] = name }
    })
    pl.tracks.slice(0, 40).forEach((t) => learnFrom(t, 0.3))
  })
  const coArtists = Object.entries(co)
    .filter(([k]) => !weights[k])
    .map(([key, weight]) => ({ key, weight, name: coNames[key] || key }))
    .sort((a, b) => b.weight - a.weight).slice(0, 8)

  // Completion vs skip: seconds-per-play near full length = loved;
  // many plays with a few seconds each = skipped, stop pushing them.
  const skippedArtists = new Set<string>()
  const byId = new Map([...input.liked, ...input.recent].map((t) => [t.id, t]))
  for (const [id, st] of Object.entries(input.trackStats || {})) {
    const t = byId.get(id)
    if (!t || !st.plays) continue
    const perPlay = st.seconds / st.plays
    const ratio = t.duration > 0 ? perPlay / t.duration : 0
    if (st.plays >= 3 && perPlay < 25) skippedArtists.add(artistKey(leadArtist(t)))
    else if (ratio >= 0.8 && st.plays >= 2) addArtist(leadArtist(t), 2.5)
  }

  const topArtists = Object.entries(weights)
    .map(([key, weight]) => ({ key, weight, name: names[key] || key }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12)

  const hasHistory =
    input.liked.length + input.recent.length + input.followedArtists.length + searchTerms.length > 0 ||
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
  ].join('::')

  return {
    artistWeights: weights,
    artistNames: names,
    topArtists,
    languages,
    moods,
    likedIds: new Set(input.liked.map((t) => t.id)),
    likedTitles: new Set(input.liked.map((t) => normTitle(t.title))),
    playlistTitles: new Set(
      input.playlists.flatMap((p) => p.tracks.map((t) => normTitle(t.title))),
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
  }
}

// ------------------------------------------------------------ scoring ---

export interface RecoTrack {
  track: Track
  score: number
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
  if (opts.excludeTitles?.has(titleKey)) return null

  const credits = creditsOf(t)
  const leadKey = artistKey(leadArtist(t))
  const maxWeight = profile.topArtists[0]?.weight || 1
  let score = 0
  let reason = ''
  let kind: 'taste' | 'explore' = 'explore'

  // Artist affinity (lead credit full, featured credits partial).
  let affinity = 0
  let affinityName = ''
  credits.forEach((name, i) => {
    const w = (profile.artistWeights[artistKey(name)] || 0) / maxWeight
    const v = i === 0 ? w : w * 0.5
    if (v > affinity) {
      affinity = v
      affinityName = name
    }
  })
  if (affinity > 0.04) {
    score += affinity * 46
    kind = 'taste'
    reason = `Because you like ${affinityName}`
  }

  // Similar to a top artist (but not already a favourite) = exploration.
  if (!reason && profile.hasHistory) {
    for (const top of profile.topArtists.slice(0, 4)) {
      if (similarArtistsFor(top.name).some((s) => artistKey(s) === leadKey)) {
        score += 20
        reason = `Similar to ${top.name}`
        break
      }
    }
  }

  // Seed similarity (radio / "because you listened").
  if (opts.seedArtistKey) {
    if (leadKey === opts.seedArtistKey) score += 26
    else if (similarArtistsFor(profile.artistNames[opts.seedArtistKey] || opts.seedArtistKey)
      .some((s) => artistKey(s) === leadKey)) score += 16
  }

  // Language + mood fit.
  const lang = detectLanguage(t)
  const totalLang = Object.values(profile.languages).reduce((a, b) => a + b, 0) || 1
  score += (profile.languages[lang] / totalLang) * 14
  const trackMoods = detectMoods(t)
  const topMood = (Object.entries(profile.moods) as [Mood, number][])
    .sort((a, b) => b[1] - a[1])[0]?.[0]
  if (topMood && trackMoods.includes(topMood)) {
    score += 7
    if (!reason) reason = `Your ${topMood} vibe`
  }

  // Learned co-listening similarity + liked title vocabulary.
  const coHit = profile.coArtists.find((c) => c.key === leadKey)
  if (coHit) {
    score += Math.min(18, 8 + coHit.weight * 3)
    if (!reason) { reason = 'Fans of your favourites play this'; kind = 'explore' }
  }
  let wordScore = 0
  for (const word of normTitle(t.title).split(' ')) wordScore += Math.min(3, profile.titleWords[word] || 0)
  score += Math.min(8, wordScore)
  // Time-of-day context (Spotify daypart): night = chill/romantic,
  // morning = energetic/devotional, evening = party/romantic.
  const hour = new Date().getHours()
  const daypart: Mood[] = hour < 6 ? ['chill', 'sad'] : hour < 11 ? ['energetic', 'devotional']
    : hour < 17 ? ['energetic', 'party'] : hour < 22 ? ['party', 'romantic'] : ['chill', 'romantic']
  if (trackMoods.some((m) => daypart.includes(m))) score += 5
  if (profile.skippedArtists.has(leadKey)) score -= 20

  // Popularity proxy: early position + surfaced by several pools.
  score += Math.max(0, 12 - c.bestPos * 0.7) + Math.min(8, (c.pools - 1) * 3)
  // Freshness.
  if (FRESH_TITLE.test(t.title)) score += 4
  if (c.source === 'trending' || c.source === 'new') score += 5

  // Penalties: heard a lot already, junk variants, no artwork.
  const plays = profile.trackPlays[t.id] || 0
  if (plays >= 5) score -= 22
  else if (plays >= 3) score -= 12
  else if (plays >= 1) score -= 5
  if (profile.recentTitles.has(titleKey)) score -= 26
  // Already saved in a playlist: known, not a discovery.
  if (profile.playlistTitles.has(titleKey)) score -= 16
  if (JUNK_TITLE.test(cleanTitle(t.title))) score -= 18
  if (!t.artwork) score -= 4

  if (c.source === 'search' && c.query) { score += 9; if (!reason || reason.startsWith('Similar')) reason = `From your search for ${c.query}` }
  if (!reason) reason = c.source === 'trending' ? 'Trending now' : c.source === 'new' ? 'New release pick' : 'New for you'
  return { track: t, score, reason, kind }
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

  for (const r of sorted) {
    if (picked.length >= count) break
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
  }).slice(0, 11)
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
      let existing = map.get(key)
      if (!existing) {
        for (const c of map.values()) if (sameSong(c.track, track)) { existing = c; break }
      }
      if (existing) {
        existing.pools++
        existing.bestPos = Math.min(existing.bestPos, pos)
        // Keep the fuller-length / artwork-bearing copy.
        if ((track.duration >= 100 && existing.track.duration < 100) ||
            (!existing.track.artwork && track.artwork)) existing.track = track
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
  discoverWeekly: RecoMix | null
  releaseRadar: RecoMix | null
  onRepeat: RecoMix | null
  topArtistName: string | null
}

let bundleCache: { key: string; at: number; bundle: RecoBundle } | null = null
let bundleInflight: { key: string; promise: Promise<RecoBundle> } | null = null
const BUNDLE_TTL = 10 * 60 * 1000

/** Cached bundle for instant revisit; stale entries refresh in background. */
export function getCachedBundle(profile: TasteProfile): RecoBundle | null {
  if (!bundleCache) return null
  const key = `${profile.fingerprint}::${dayKey()}`
  return bundleCache.key === key ? bundleCache.bundle : null
}

export function fetchRecommendations(profile: TasteProfile): Promise<RecoBundle> {
  const key = `${profile.fingerprint}::${dayKey()}`
  if (bundleCache?.key === key && Date.now() - bundleCache.at < BUNDLE_TTL) {
    return Promise.resolve(bundleCache.bundle)
  }
  if (bundleInflight?.key === key) return bundleInflight.promise
  const promise = buildBundle(profile)
    .then((bundle) => {
      bundleCache = { key, at: Date.now(), bundle }
      return bundle
    })
    .finally(() => {
      if (bundleInflight?.key === key) bundleInflight = null
    })
  bundleInflight = { key, promise }
  return promise
}

async function buildBundle(profile: TasteProfile): Promise<RecoBundle> {
  const top = profile.topArtists
  const topLang = (Object.entries(profile.languages) as [Language, number][])
    .sort((a, b) => b[1] - a[1])[0]?.[0] || 'hindi'
  const topMood = (Object.entries(profile.moods) as [Mood, number][])
    .sort((a, b) => b[1] - a[1])[0]?.[0]

  const queries: { q: string; source: string }[] = []
  if (profile.hasHistory && top.length) {
    queries.push({ q: top[0].name, source: 'taste' })
    if (top[1]) queries.push({ q: top[1].name, source: 'taste' })
    profile.searchTerms.slice(0, 2).forEach((q) => queries.push({ q, source: 'search' }))
    // Similar artists of the top two = exploration seeds.
    const sims = [
      ...similarArtistsFor(top[0].name).slice(0, 2),
      ...(top[1] ? similarArtistsFor(top[1].name).slice(0, 1) : []),
    ]
    sims.forEach((name) => queries.push({ q: name, source: 'similar' }))
    profile.coArtists.slice(0, 2).forEach((c) => queries.push({ q: c.name, source: 'similar' }))
    if (topMood) queries.push({ q: MOOD_QUERY[topMood], source: 'mood' })
    queries.push({ q: `${top[0].name} ${topMood || 'romantic'} songs`, source: 'taste' })
    queries.push({ q: LANGUAGE_QUERY[topLang], source: 'trending' })
    queries.push({ q: `new ${top[0].name} songs`, source: 'new' })
  } else {
    // Guest / no history: smart trending mix across the big lanes.
    queries.push(
      { q: 'trending hindi songs', source: 'trending' },
      { q: 'punjabi hits', source: 'trending' },
      { q: 'romantic hindi songs', source: 'mood' },
      { q: 'new hindi songs 2026', source: 'new' },
      { q: 'bollywood hits', source: 'trending' },
      { q: 'arijit singh', source: 'taste' },
      ...profile.searchTerms.slice(0, 2).map((q) => ({ q, source: 'search' })),
    )
  }

  const pools = await fetchPools(queries)
  const scored = scoreAll(pools, profile)
  const used = new Set<string>()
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

  // Daily Mix — seeded by date + taste so it refreshes daily, stable today.
  const rng = seededRng(`${dayKey()}::${profile.fingerprint}`)
  const dailyScored = scored.map((r) => ({ ...r, score: r.score + rng() * 18 }))
  const dailyMix = selectDiverse(dailyScored, 20, { maxPerArtist: 3 })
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
    const penalised = list.map((r) => ({ ...r, score: r.score - (mixUse[songKey(r.track)] || 0) * 16 }))
    const tracks = selectDiverse(penalised, n, { maxPerArtist: 3, exploreRatio })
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
    tracks: profile.onRepeat.map((track) => ({ track, score: 0, reason: 'On repeat', kind: 'taste' as const })),
    accent: accents[1],
  } : null

  return {
    personalized: profile.hasHistory,
    madeForYou,
    becauseYouListened,
    becauseRows,
    moreLikeFavourites,
    dailyMixes,
    discoverWeekly,
    releaseRadar,
    onRepeat,
    dailyMix,
    dailyLabel,
    topArtistName: top[0]?.name || null,
  }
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
  let pools = await fetchPools(queries)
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
  const pools = await fetchPools([
    { q: name, source: 'taste' },
    { q: `best of ${name}`, source: 'taste' },
    ...sims.map((s) => ({ q: s, source: 'similar' })),
  ])
  const scored = scoreAll(pools, profile, { seedArtistKey: artistKey(name) })
  // Artist radio stays artist-led: boost the seed artist's own tracks.
  const boosted = scored.map((r) =>
    artistKey(leadArtist(r.track)) === artistKey(name) ? { ...r, score: r.score + 14 } : r,
  )
  return selectDiverse(boosted, count, { maxPerArtist: 6, exploreRatio: 0.3 }).map((r) => r.track)
}
