import type { Track } from '../types'
import { cleanTitle, dedupe, leadArtist, normTitle } from '../utils/format'
import { searchTracks } from './api/saavn'
import { currentProfile } from './radio'
import { artistKey, detectMoods, type Mood } from './recommend'

export type DjMoodId =
  | 'energy'
  | 'party'
  | 'romantic'
  | 'chill'
  | 'focus'
  | 'sad'
  | 'nostalgic'
  | 'surprise'

export interface DjMood {
  id: DjMoodId
  label: string
  tagline: string
  accent: string
  /** 0 = feather-light, 1 = full send. Drives the set's energy arc. */
  energy: number
  queries: string[]
  mood?: Mood
}

export const DJ_MOODS: DjMood[] = [
  {
    id: 'energy', label: 'Energy Boost', tagline: 'Big hooks, bigger drops', accent: '#3454A1', energy: 0.92,
    queries: ['energetic dance songs', 'workout motivation songs', 'punjabi party songs', 'bollywood dance hits'],
    mood: 'energetic',
  },
  {
    id: 'party', label: 'Party Starter', tagline: 'Everyone on the floor', accent: '#7c4a12', energy: 1,
    queries: ['punjabi party songs', 'bollywood party hits', 'dance hits hindi', 'bhangra party songs'],
    mood: 'party',
  },
  {
    id: 'romantic', label: 'Romantic Flow', tagline: 'Soft lights, warm hearts', accent: '#6d3049', energy: 0.38,
    queries: ['romantic hindi songs', 'arijit singh romantic', 'love songs hindi', 'shreya ghoshal romantic'],
    mood: 'romantic',
  },
  {
    id: 'chill', label: 'Chill Night', tagline: 'Slow down and breathe', accent: '#24584c', energy: 0.24,
    queries: ['chill lofi hindi', 'late night hindi songs', 'acoustic hindi songs', 'relaxing hindi songs'],
    mood: 'chill',
  },
  {
    id: 'focus', label: 'Focus Flow', tagline: 'Deep work, deep sound', accent: '#2e4a66', energy: 0.3,
    queries: ['instrumental music', 'focus instrumental study', 'piano instrumental', 'lofi instrumental'],
    mood: 'chill',
  },
  {
    id: 'sad', label: 'Sad & Soulful', tagline: 'For the feelings', accent: '#3d3a63', energy: 0.28,
    queries: ['sad hindi songs', 'heartbreak hindi songs', 'arijit singh sad', 'soulful hindi songs'],
    mood: 'sad',
  },
  {
    id: 'nostalgic', label: 'Nostalgic Gold', tagline: 'Old songs, golden memories', accent: '#6b4d1f', energy: 0.45,
    queries: ['90s hindi classics', 'old bollywood hits', 'kishore kumar hits', 'evergreen hindi songs'],
    mood: 'nostalgic',
  },
  {
    id: 'surprise', label: 'Surprise Me', tagline: 'Your taste, remixed', accent: '#3454A1', energy: 0.65,
    queries: ['trending hindi songs', 'new hindi songs 2026', 'punjabi hits', 'english hits'],
  },
]

export interface DjMix {
  mood: DjMood
  tracks: Track[]
  /** Short DJ-style line describing how this set was built. */
  note: string
}

const titleEnergy = (t: Track): number => {
  const moods = detectMoods(t)
  let e = 0.5
  if (moods.includes('party')) e += 0.32
  if (moods.includes('energetic')) e += 0.28
  if (moods.includes('romantic')) e -= 0.14
  if (moods.includes('chill')) e -= 0.22
  if (moods.includes('sad')) e -= 0.2
  if (/\b(remix|dj|club|bass|drop|anthem)\b/i.test(t.title)) e += 0.12
  if (/\b(unplugged|acoustic|lofi|lo-fi|reprise|slow)\b/i.test(t.title)) e -= 0.12
  return Math.min(1, Math.max(0, e))
}

/**
 * AI DJ — a taste-aware set builder. It reads the listener's profile
 * (liked / recent / top artists / searches), pulls several mood lanes
 * from the catalog in parallel, scores every candidate for mood fit +
 * personal taste, then sequences the winners into an energy arc:
 * warm-up → peak → cool-down, never repeating an artist back-to-back.
 * Every track is a real catalog result; nothing is invented.
 */
export async function buildAiDjMix(id: DjMoodId, count = 30): Promise<DjMix> {
  const mood = DJ_MOODS.find((m) => m.id === id) || DJ_MOODS[0]
  const profile = currentProfile()
  const tasteQueries = profile.topArtists.slice(0, 2).map((a: { name: string }) => a.name)
  const queries = [...mood.queries, ...(id === 'surprise' ? tasteQueries : tasteQueries.slice(0, 1))]

  const settled = await Promise.allSettled(queries.map((q) => searchTracks(q)))
  const pools = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  if (!pools.length) throw new Error('AI DJ could not load songs. Check your connection and try again.')

  const recentTitles = profile.recentTitles
  const scored = dedupe(pools)
    .filter((t) => t.duration === 0 || (t.duration >= 90 && t.duration <= 600))
    .map((t) => {
      let score = Math.random() * 6
      const moods = detectMoods(t)
      if (mood.mood && moods.includes(mood.mood)) score += 26
      // Energy fit: distance from the mood's target energy.
      score += 18 * (1 - Math.abs(titleEnergy(t) - mood.energy))
      // Personal taste: known artists rise, but never dominate the set.
      const w = profile.artistWeights[artistKey(leadArtist(t))] || 0
      score += Math.min(20, w * 2.2)
      if (profile.likedTitles.has(normTitle(t.title))) score += 7
      if (recentTitles.has(normTitle(t.title))) score -= 10
      if (t.artwork) score += 2
      return { track: t, score, energy: titleEnergy(t) }
    })
    .sort((a, b) => b.score - a.score)

  // Diversity pass: cap per artist, unique titles.
  const perArtist = new Map<string, number>()
  const seenTitles = new Set<string>()
  const picked: typeof scored = []
  for (const item of scored) {
    const key = artistKey(leadArtist(item.track))
    const title = normTitle(item.track.title)
    if (seenTitles.has(title)) continue
    if ((perArtist.get(key) || 0) >= 2) continue
    seenTitles.add(title)
    perArtist.set(key, (perArtist.get(key) || 0) + 1)
    picked.push(item)
    if (picked.length >= count) break
  }
  if (picked.length < 5) throw new Error('AI DJ needs a few more songs for this mood. Try another mood.')

  // Sequence into an arc around the mood's energy: open a touch below
  // target, peak in the middle, land softly. Greedy nearest-energy
  // walk with an artist-spacing rule keeps it feeling mixed, not shuffled.
  const remaining = [...picked]
  const ordered: Track[] = []
  let lastArtist = ''
  for (let i = 0; i < picked.length; i++) {
    const p = picked.length <= 1 ? 0 : i / (picked.length - 1)
    const arc = Math.sin(p * Math.PI) // 0 → 1 → 0
    const target = Math.min(1, Math.max(0, mood.energy * (0.78 + 0.34 * arc)))
    let best = -1
    let bestCost = Infinity
    remaining.forEach((item, idx) => {
      const artist = artistKey(leadArtist(item.track))
      const cost =
        Math.abs(item.energy - target) * 10 -
        item.score / 60 +
        (artist === lastArtist ? 4 : 0)
      if (cost < bestCost) { bestCost = cost; best = idx }
    })
    const [next] = remaining.splice(best, 1)
    ordered.push(next.track)
    lastArtist = artistKey(leadArtist(next.track))
  }

  const top = profile.topArtists[0]?.name
  const note = profile.hasHistory && top
    ? `${mood.label} · tuned to your taste for ${top}, sequenced as one flowing set`
    : `${mood.label} · ${cleanTitle(ordered[0].title)} opens a ${ordered.length}-song flowing set`
  return { mood, tracks: ordered, note }
}
