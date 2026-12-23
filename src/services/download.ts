import { getStreamUrl } from './api/saavn'
import type { Track } from '../types'
import { cleanTitle, creditLine } from '../utils/format'
import { useUi } from '../store/ui'

/**
 * Song download — ADMIN ONLY (work06731@gmail.com). The buttons that call
 * this are rendered only for the admin account; non-admins never see them.
 * Stream is Saavn's AAC file, saved as .m4a (the real file, not fake MP3).
 */
export async function downloadTrack(track: Track) {
  const toast = useUi.getState().toast
  try {
    toast('Downloading…')
    const url = await getStreamUrl(track.id)
    const res = await fetch(url)
    if (!res.ok) throw new Error('download failed')
    const blob = await res.blob()
    const name = `${cleanTitle(track.title)} - ${creditLine(track)}`
      .replace(/[\\/:*?"<>|]/g, '')
      .slice(0, 120)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${name}.m4a`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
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
