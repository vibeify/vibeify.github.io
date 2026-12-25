import type { Track } from '../types'
import { useLibrary } from '../store/library'
import { useStats } from '../store/stats'
import {
  buildTasteProfile,
  recommendForArtist,
  recommendForSeed,
  type TasteProfile,
} from './recommend'

/** Current taste profile from the stores (radio/autoplay personalization). */
export function currentProfile(): TasteProfile {
  const lib = useLibrary.getState()
  const stats = useStats.getState()
  return buildTasteProfile({
    liked: lib.liked,
    recent: lib.recent,
    followedArtists: lib.followedArtists,
    playlists: lib.playlists,
    savedAlbums: lib.savedAlbums,
    searchHistory: lib.searchHistory,
    artistStats: Object.values(stats.byArtist),
    trackPlays: Object.fromEntries(Object.values(stats.byTrack).map((t) => [t.id, t.plays])),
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
  // Seed first, and never twice (a different-id copy of the seed can
  // slip through title exclusion when credits differ).
  return [seed, ...similar.filter((t) => t.id !== seed.id)]
}

/** Radio queue seeded by an artist name (artist-led, similar artists mixed in). */
export async function radioFromArtist(name: string): Promise<Track[]> {
  return recommendForArtist(name, currentProfile(), 25)
}
