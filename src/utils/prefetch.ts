import type { Track } from '../types'
import { getStreamUrl, searchRich } from '../services/api/saavn'

/** Warm the API cache so artist/album pages open instantly on click. */
export const prefetchArtist = (name: string) => {
  if (name?.trim()) void searchRich(name, 18).catch(() => {})
}
export const prefetchAlbum = (title: string) => {
  if (title?.trim()) void searchRich(title, 18).catch(() => {})
}
/** Warm the stream-URL cache on hover/focus so play starts instantly. */
export const prefetchStream = (track: Track) => {
  if (track?.id) void getStreamUrl(track.id).catch(() => {})
}
