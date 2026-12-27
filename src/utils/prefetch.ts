import type { Track } from '../types'
import { getStreamUrl, searchRich } from '../services/api/saavn'
import { useSettings } from '../store/settings'

/** Hover/focus prefetch is a luxury — Data Saver turns it off. */
const saverOn = () => useSettings.getState().dataSaver

/** Warm the API cache so artist/album pages open instantly on click. */
export const prefetchArtist = (name: string) => {
  if (!saverOn() && name?.trim()) void searchRich(name, 18).catch(() => {})
}
export const prefetchAlbum = (title: string) => {
  if (!saverOn() && title?.trim()) void searchRich(title, 18).catch(() => {})
}
/** Warm the stream-URL cache on hover/focus so play starts instantly. */
export const prefetchStream = (track: Track) => {
  if (!saverOn() && track?.id) void getStreamUrl(track.id, false, undefined, 1, 6000, true, 'prefetch').catch(() => {})
}
