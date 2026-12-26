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
    // The stream URL is never put in the DOM, never opened in a tab
    // and never shown to the listener: the file is fetched as a blob
    // and saved from a temporary object URL on this site only, so the
    // direct link cannot be copied or misused. One retry with a fresh
    // stream URL covers an expired CDN link.
    let blob: Blob | null = null
    for (let attempt = 0; attempt < 2 && !blob; attempt++) {
      try {
        // Explicit 320kbps: admin download always gets the best file,
        // whatever the streaming quality setting is.
        const url = await getStreamUrl(track.id, attempt > 0, 320)
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 90_000)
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
      } catch {
        blob = null
      }
    }
    if (!blob) throw new Error('download failed')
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
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
    toast('Download complete')
  } catch {
    // No fallback that exposes the stream link: if the blob fetch
    // fails, say so and let the listener retry from this site.
    toast('Download failed — try again')
  } finally {
    downloading = false
  }
}
