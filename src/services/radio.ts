import type { Track } from '../types'
import { useLibrary } from '../store/library'
import { useRecommendation } from '../store/recommendation'
import { useStats } from '../store/stats'
import {
  buildTasteProfile,
  recommendForArtist,
  recommendForSeed,
  type TasteProfile,
} from './recommend'
import { sameSong } from '../utils/format'

/** Current taste profile from the stores (radio/autoplay personalization). */
export function currentProfile(): TasteProfile {
  const lib = useLibrary.getState()
  const stats = useStats.getState()
  const reco = useRecommendation.getState()
  // Personalization off: seed-based radio still works, taste does not.
  if (!reco.personalized) {
    return buildTasteProfile({
      liked: [], recent: [], followedArtists: [], playlists: [],
      savedAlbums: [], searchHistory: [], notInterested: reco.notInterested,
      artistStats: [], trackPlays: {}, trackStats: {},
    })
  }
  return buildTasteProfile({
    liked: lib.liked,
    recent: lib.recent,
    followedArtists: lib.followedArtists,
    playlists: lib.playlists,
    savedAlbums: lib.savedAlbums,
    searchHistory: lib.searchHistory,
    notInterested: reco.notInterested,
    tasteArtists: reco.tasteArtists,
    artistStats: Object.values(stats.byArtist),
    trackPlays: Object.fromEntries(Object.values(stats.byTrack).map((t) => [t.id, t.plays])),
    // Completion/skip signal for the hybrid behaviour component —
    // radio previously built profiles without it.
    trackStats: Object.fromEntries(
      Object.values(stats.byTrack).map((t) => [t.id, { plays: t.plays, seconds: t.seconds }]),
    ),
  })
}

/**
 * Similar songs for a seed track — recommender-scored (seed artist +
 * similar artists + the user's taste), diversity-filtered, already-heard
 * titles excluded. Powers autoplay-next too.
 */
export async function similarTracks(seed: Track, exclude: Track[] = [], count = 20): Promise<Track[]> {
  return recommendForSeed(seed, currentProfile(), exclude, count)
}

/** Radio queue seeded by a song: the song first, then recommendations. */
export async function radioFromTrack(seed: Track): Promise<Track[]> {
  const similar = await similarTracks(seed, [], 24)
  // Seed first, and never twice: a different-id copy/variant of the
  // seed (remix/lofi/cover, slightly different credits) must not
  // replay right after it — same-song test, not just id.
  const queue: Track[] = [seed]
  for (const t of similar) {
    if (!queue.some((x) => x.id === t.id || sameSong(x, t))) queue.push(t)
  }
  return queue
}

/** Radio queue seeded by an artist name (artist-led, similar artists mixed in). */
export async function radioFromArtist(name: string): Promise<Track[]> {
  return recommendForArtist(name, currentProfile(), 25)
}
