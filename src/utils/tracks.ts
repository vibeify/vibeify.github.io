import type { Track } from '../types'

function trackKey(track: Track): string {
  return track.id || `${track.title.trim().toLowerCase()}|${track.artist.trim().toLowerCase()}`
}

export function dedupe<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (!item.id || seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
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

export function withoutSongs<T extends { id: string }>(items: T[], excluded: Iterable<string>): T[] {
  const excludedIds = new Set(excluded)
  return dedupe(items).filter((item) => !excludedIds.has(item.id))
}
