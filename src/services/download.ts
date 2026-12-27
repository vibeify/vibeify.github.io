import { applyQuality, getStreamUrl, peekStreamCache } from './api/saavn'
import { getCachedAudio, putPlayCachedAudio } from './audioCache'
import type { Track } from '../types'
import { cleanTitle, creditLine } from '../utils/format'
import { useUi } from '../store/ui'
import { useAuth } from '../store/auth'
import { isAdminUser } from './admin'
import { useSiteConfig } from '../store/siteConfig'
import { safeHttpsUrl } from '../utils/validate'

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
  // One stable toast for the whole download: progress, complete and
  // failed all update this same toast in place, so it never flashes,
  // stacks or replays its enter animation.
  const TOAST_ID = 'download-progress'
  try {
    toast('Downloading… 0%', { id: TOAST_ID, duration: 60000 })
    // Stream URL never in DOM/tab/shown: blob fetch -> object URL save.
    // Strengthened: fresh stream each attempt, quality fallback
    // 320 -> 160 -> 96, chunked read with progress, Range resume of
    // partial bytes when CDN allows (206), restart on 200.
    let blob: Blob | null = null
    let lastPct = 0
    let lastShownAt = 0
    const progress = (done: number, total: number) => {
      if (!total) return
      const pct = Math.min(99, Math.floor((done / total) * 100))
      // Monotonic + throttled: never go backwards on a retry/route
      // change, update at most every 500ms and only on a real change,
      // so the toast text changes smoothly instead of flashing.
      if (pct <= lastPct) return
      const now = Date.now()
      if (pct < 99 && now - lastShownAt < 500) return
      lastPct = pct
      lastShownAt = now
      toast(`Downloading… ${pct}%`, { id: TOAST_ID, duration: 60000 })
    }
    // Root cause of "Download failed": CSP connect-src did not allow
    // the audio CDN (aac.saavncdn.com), so every blob fetch was
    // blocked before CORS. CSP now allows it; CDN sends ACAO:*.
    // Direct only: third-party CORS proxies would receive the stream
    // URL, which must never leave this site. The CDN sends ACAO:* and
    // CSP allows it, so the direct blob fetch is the supported route.
    const routes = (url: string) => [url]
    // Cache-first (Krishna, 2026-12-27): audio already on this device
    // (offline save / played-song cache) downloads with ZERO
    // Cloudflare API calls. A lower-quality cached copy is used only
    // when no fresh stream URL is cached either — otherwise the HD
    // file comes from the CDN via the cached URL, still zero API.
    const cached = await getCachedAudio(track.id).catch(() => null)
    if (cached && (cached.kbps === 0 || cached.kbps >= 320 || !peekStreamCache(track.id, 320, track))) {
      blob = cached.blob
      progress(blob.size, blob.size)
    }
    // Resolve the stream URL at most once (cache-first inside
    // getStreamUrl); quality fallback rewrites the CDN suffix, and a
    // fresh API resolve happens only if the CDN says the URL expired.
    let resolvedUrl: string | null = null
    let downloadedKbps = 320
    let refreshed = false
    outer: for (const kbps of blob ? [] : [320, 160, 96]) {
      let parts: Uint8Array[] = []
      let received = 0
      for (let attempt = 0; attempt < 3 && !blob; attempt++) {
       if (!resolvedUrl) {
         resolvedUrl = safeHttpsUrl(
           await getStreamUrl(track.id, refreshed, 320, 3, 10000, false, 'playback', track),
           4096,
         )
       }
       const streamUrl = resolvedUrl ? applyQuality(resolvedUrl, kbps) : null
       if (!streamUrl) throw new Error('download failed')
       for (const routeUrl of routes(streamUrl)) {
        try {
          const ctrl = new AbortController()
          const timer = setTimeout(() => ctrl.abort(), 90_000)
          try {
            const headers: Record<string, string> = {}
            if (received > 0 && routeUrl.startsWith('https://aac.')) headers.Range = `bytes=${received}-`
            const res = await fetch(routeUrl, { referrerPolicy: 'no-referrer', signal: ctrl.signal, headers })
            if (!res.ok && res.status !== 206) {
              // Expired signed URL: allow exactly one fresh API resolve.
              if ([401, 403, 410].includes(res.status) && !refreshed) {
                refreshed = true
                resolvedUrl = null
                parts = []; received = 0
              }
              throw new Error('download failed')
            }
            const type = res.headers.get('content-type') || ''
            if (/text\/html/i.test(type)) throw new Error('not audio')
            if (received > 0 && res.status !== 206) { parts = []; received = 0 }
            const total = received + Number(res.headers.get('content-length') || 0)
            if (res.body) {
              const reader = res.body.getReader()
              for (;;) {
                const { done, value } = await reader.read()
                if (done) break
                if (value) { parts.push(value); received += value.length; progress(received, total) }
              }
            } else {
              const buf = new Uint8Array(await res.arrayBuffer())
              parts = [buf]; received = buf.length
            }
            if (!received) throw new Error('empty')
            if (total && received < total) throw new Error('incomplete')
            blob = new Blob(parts as BlobPart[], { type: type || 'audio/mp4' })
            downloadedKbps = kbps
            break outer
          } finally { clearTimeout(timer) }
        } catch { /* next route */ }
       }
       if (!blob && attempt < 2) await new Promise((r) => setTimeout(r, 600 * (attempt + 1)))
      }
    }
    if (!blob) throw new Error('download failed')
    if (!blob.size) throw new Error('empty download')
    // Keep it on-device: the next download of this song is cache-only.
    if (!cached || cached.blob !== blob) void putPlayCachedAudio(track.id, blob, downloadedKbps)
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
    toast('Download complete', { id: TOAST_ID })
  } catch {
    // No fallback that exposes the stream link: if the blob fetch
    // fails, say so and let the listener retry from this site.
    toast('Download failed — try again', { id: TOAST_ID })
  } finally {
    downloading = false
  }
}
