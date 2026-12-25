import type { Track } from '../types'

function trackKey(track: Track): string {
  return track.id || `${track.title.trim().toLowerCase()}|${track.artist.trim().toLowerCase()}`
}

export function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>()
  return tracks.filter((track) => {
    const key = trackKey(track)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function withoutSongs(tracks: Track[], excluded: Track[] = []): Track[] {
  const excludedKeys = new Set(excluded.map(trackKey))
  return dedupeTracks(tracks).filter((track) => !excludedKeys.has(trackKey(track)))
}
