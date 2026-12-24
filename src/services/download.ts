import { getStreamUrl } from './api/saavn'
import type { Track } from '../types'
import { cleanTitle, creditLine } from '../utils/format'
import { useUi } from '../store/ui'
import { useAuth } from '../store/auth'
import { isAdminUser } from './admin'
import { useSiteConfig } from '../store/siteConfig'

/**
 * Song download — verified admin, or everyone when the admin turns
 * ON "download for all" in the dashboard (RTDB config). Buttons
 * render only when allowed, and this function re-checks internally
 * (defence in depth), so a stray call from anywhere else in the UI
 * cannot trigger a download.
 * Stream is Saavn's AAC file, saved as .m4a (the real file, not fake MP3).
 */
let downloading = false

export async function downloadTrack(track: Track) {
  const toast = useUi.getState().toast
  if (
    !isAdminUser(useAuth.getState().user) &&
    !useSiteConfig.getState().downloadForAll
  )
    return
  if (downloading) {
    toast('A download is already in progress')
    return
  }
  downloading = true
  try {
    toast('Downloading…')
    // Explicit 320kbps: admin download always gets the best file,
    // whatever the streaming quality setting is.
    const url = await getStreamUrl(track.id, false, 320)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 90_000)
    let blob: Blob
    try {
      const res = await fetch(url, { referrerPolicy: 'no-referrer', signal: ctrl.signal })
      if (!res.ok) throw new Error('download failed')
      // An HTML error page must never be saved as .m4a.
      const type = res.headers.get('content-type') || ''
      if (/text\/html/i.test(type)) throw new Error('not audio')
      blob = await res.blob()
    } finally {
      clearTimeout(timer)
    }
    if (!blob.size) throw new Error('empty download')
    const name =
      `${cleanTitle(track.title)} - ${creditLine(track)}`
        .replace(/[\\/:*?"<>|]/g, '')
        .split('')
        .filter((c) => c.charCodeAt(0) >= 32)
        .join('')
        .replace(/^[.\s]+/, '')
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
    downloading = false
    // CORS/network fallback: open the stream so admin can save manually.
    try {
      const url = await getStreamUrl(track.id)
      window.open(url, '_blank', 'noopener')
      toast('Opened stream — save it from there')
    } catch {
      toast('Download failed — try again')
    }
  } finally {
    downloading = false
  }
}
