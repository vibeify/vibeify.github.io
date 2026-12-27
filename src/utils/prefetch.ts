import type { Track } from '../types'
import { searchRich } from '../services/api/saavn'
import { useSettings } from '../store/settings'

/** Hover/focus prefetch is a luxury — Data Saver turns it off. */
const saverOn = () => useSettings.getState().dataSaver

/** Warm the free-catalog cache so artist/album pages open instantly.
 *  searchRich uses iTunes/Deezer/Audius only — never Krishna's API. */
export const prefetchArtist = (name: string) => {
  if (!saverOn() && name?.trim()) void searchRich(name, 18).catch(() => {})
}
export const prefetchAlbum = (title: string) => {
  if (!saverOn() && title?.trim()) void searchRich(title, 18).catch(() => {})
}
/**
 * Stream prefetch is DISABLED (Krishna, 2026-12-27): his Cloudflare
 * API must be called only when a song actually plays (or downloads),
 * never on hover/focus. Kept as a no-op so card call sites stay
 * unchanged; play resolves cache-first at tap time.
 */
export const prefetchStream = (_track: Track) => {}
