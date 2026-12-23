import type { Track } from '../types'
import { cleanTitle, creditLine } from './format'

/** Deep link that opens this exact song on VIBEIFY. Metadata rides in the
 *  query so the landing page can render instantly (the catalog API has no
 *  get-by-id endpoint); playback streams by id. */
export function trackShareUrl(track: Track): string {
  const q = new URLSearchParams({
    t: cleanTitle(track.title),
    a: creditLine(track),
    d: String(Math.round(track.duration || 0)),
  })
  if (track.artwork?.startsWith('https://')) q.set('art', track.artwork)
  return `${window.location.origin}${window.location.pathname}#/track/${encodeURIComponent(track.id)}?${q}`
}

export async function shareTrack(track: Track, toast: (m: string) => void) {
  const url = trackShareUrl(track)
  const text = `${cleanTitle(track.title)} — ${creditLine(track)} on VIBEIFY`
  try {
    if (navigator.share) {
      await navigator.share({ title: text, text, url })
      return
    }
  } catch {
    return // user dismissed the share sheet
  }
  try {
    await navigator.clipboard.writeText(url)
    toast('Song link copied')
  } catch {
    toast('Could not copy link')
  }
}
