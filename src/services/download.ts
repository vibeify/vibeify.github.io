import { getStreamUrl } from './api/saavn'
import type { Track } from '../types'
import { cleanTitle, creditLine } from '../utils/format'
import { useUi } from '../store/ui'
import { useAuth } from '../store/auth'
import { isAdminUser } from './admin'

/**
 * Song download — ADMIN ONLY. Buttons render only for the verified admin
 * account, and this function re-checks internally (defence in depth), so
 * a stray call from anywhere else in the UI cannot trigger a download.
 * Stream is Saavn's AAC file, saved as .m4a (the real file, not fake MP3).
 */
export async function downloadTrack(track: Track) {
  const toast = useUi.getState().toast
  if (!isAdminUser(useAuth.getState().user)) return
  try {
    toast('Downloading…')
    const url = await getStreamUrl(track.id)
    const res = await fetch(url, { referrerPolicy: 'no-referrer' })
    if (!res.ok) throw new Error('download failed')
    const blob = await res.blob()
    if (!blob.size) throw new Error('empty download')
    const name =
      `${cleanTitle(track.title)} - ${creditLine(track)}`
        .replace(/[\\/:*?"<>|]/g, '')
        .trim()
        .slice(0, 120) || 'vibeify-track'
    const objectUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = objectUrl
    a.download = `${name}.m4a`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
    toast('Download complete')
  } catch {
    // CORS/network fallback: open the stream so admin can save manually.
    try {
      const url = await getStreamUrl(track.id)
      window.open(url, '_blank', 'noopener')
      toast('Opened stream — save it from there')
    } catch {
      toast('Download failed — try again')
    }
  }
}
