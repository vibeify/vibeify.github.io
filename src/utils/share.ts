import type { Track } from '../types'
import { cleanTitle, creditLine } from './format'

/** Canonical public origin — share links always point at the live site. */
export const SITE_URL = 'https://vibeify.github.io/'
export const SITE_TAGLINE =
  'VIBEIFY — Feel the Music. Free music streaming in up to 320 kbps with synced lyrics.'

/** Deep link that opens this exact song on VIBEIFY. Metadata rides in the
 *  query so the landing page renders instantly; `via` marks shared traffic. */
export function trackShareUrl(track: Track): string {
  const q = new URLSearchParams({
    t: cleanTitle(track.title),
    a: creditLine(track),
    d: String(Math.round(track.duration || 0)),
    via: 'share',
  })
  if (track.artwork?.startsWith('https://')) q.set('art', track.artwork)
  return `${SITE_URL}#/track/${encodeURIComponent(track.id)}?${q}`
}

export function inviteUrl(): string {
  return `${SITE_URL}?via=invite`
}

export function trackShareText(track: Track): string {
  return `Listen to "${cleanTitle(track.title)}" by ${creditLine(track)} on VIBEIFY — free, up to 320 kbps with synced lyrics.`
}

async function copyText(text: string, toast: (m: string) => void, doneMsg: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(doneMsg)
    return
  } catch {
    /* clipboard API unavailable — legacy fallback below */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    toast(ok ? doneMsg : 'Could not copy link')
  } catch {
    toast('Could not copy link')
  }
}

async function nativeShare(data: ShareData): Promise<'shared' | 'dismissed' | 'unsupported'> {
  if (!navigator.share) return 'unsupported'
  try {
    await navigator.share(data)
    return 'shared'
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return 'dismissed'
    return 'unsupported'
  }
}

export async function shareTrack(track: Track, toast: (m: string) => void) {
  const url = trackShareUrl(track)
  const result = await nativeShare({
    title: `${cleanTitle(track.title)} — ${creditLine(track)} on VIBEIFY`,
    text: trackShareText(track),
    url,
  })
  if (result !== 'unsupported') return
  await copyText(url, toast, 'Song link copied')
}

/** Invite friends to VIBEIFY itself — the viral loop entry point. */
export async function shareApp(toast: (m: string) => void) {
  const url = inviteUrl()
  const result = await nativeShare({ title: 'VIBEIFY — Feel the Music', text: SITE_TAGLINE, url })
  if (result !== 'unsupported') return
  await copyText(url, toast, 'Invite link copied')
}

export type ShareChannel = 'whatsapp' | 'telegram' | 'x' | 'facebook'

/** Direct social share intents (zero cost, no SDKs). */
export function shareToChannel(channel: ShareChannel, text: string, url: string) {
  const t = encodeURIComponent(text)
  const u = encodeURIComponent(url)
  const href =
    channel === 'whatsapp'
      ? `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`
      : channel === 'telegram'
        ? `https://t.me/share/url?url=${u}&text=${t}`
        : channel === 'x'
          ? `https://twitter.com/intent/tweet?text=${t}&url=${u}&hashtags=VIBEIFY,FeelTheMusic`
          : `https://www.facebook.com/sharer/sharer.php?u=${u}`
  window.open(href, '_blank', 'noopener,noreferrer,width=640,height=560')
}

export function shareTrackToChannel(track: Track, channel: ShareChannel) {
  shareToChannel(channel, trackShareText(track), trackShareUrl(track))
}

export function shareAppToChannel(channel: ShareChannel) {
  shareToChannel(channel, SITE_TAGLINE, inviteUrl())
}

/* ---------- Share-card image (1080x1080, for status / stories) ---------- */

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line)
      line = word
      if (lines.length === maxLines) break
    } else {
      line = next
    }
  }
  if (line && lines.length < maxLines) lines.push(line)
  if (lines.length === maxLines) {
    let last = lines[maxLines - 1]
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1)
    lines[maxLines - 1] = `${last.trim()}…`
  }
  return lines
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** Render a premium VIBEIFY share card for a song and share/download it.
 *  Artwork is drawn when its CDN allows CORS; otherwise a cobalt gradient
 *  card is produced — the card always succeeds. */
export async function shareTrackCard(track: Track, toast: (m: string) => void) {
  try {
    const S = 1080
    const canvas = document.createElement('canvas')
    canvas.width = S
    canvas.height = S
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')

    ctx.fillStyle = '#171817'
    ctx.fillRect(0, 0, S, S)
    const glow = ctx.createRadialGradient(S / 2, 380, 60, S / 2, 380, 640)
    glow.addColorStop(0, 'rgba(52,84,161,0.85)')
    glow.addColorStop(1, 'rgba(23,24,23,0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, S, S)

    const art = track.artwork?.startsWith('https://') ? await loadImage(track.artwork) : null
    const size = 560
    const x = (S - size) / 2
    const y = 120
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(x, y, size, size, 48)
    ctx.clip()
    if (art) {
      const scale = Math.max(size / art.width, size / art.height)
      const w = art.width * scale
      const h = art.height * scale
      ctx.drawImage(art, x + (size - w) / 2, y + (size - h) / 2, w, h)
    } else {
      const grad = ctx.createLinearGradient(x, y, x + size, y + size)
      grad.addColorStop(0, '#3454a1')
      grad.addColorStop(1, '#1d2c52')
      ctx.fillStyle = grad
      ctx.fillRect(x, y, size, size)
      ctx.fillStyle = 'rgba(242,240,233,0.92)'
      ctx.font = '700 260px Inter, system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('♪', S / 2, y + size / 2 + 10)
    }
    ctx.restore()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = '#f2f0e9'
    ctx.font = '800 58px Inter, system-ui, sans-serif'
    const titleLines = wrapText(ctx, cleanTitle(track.title), S - 160, 2)
    titleLines.forEach((line, i) => ctx.fillText(line, S / 2, 780 + i * 68))
    ctx.fillStyle = 'rgba(242,240,233,0.72)'
    ctx.font = '500 38px Inter, system-ui, sans-serif'
    const artistLines = wrapText(ctx, creditLine(track), S - 200, 1)
    ctx.fillText(artistLines[0] ?? '', S / 2, 780 + titleLines.length * 68 + 14)

    ctx.fillStyle = '#8fb0e8'
    ctx.font = '800 34px Inter, system-ui, sans-serif'
    ctx.fillText('V I B E I F Y', S / 2, S - 84)
    ctx.fillStyle = 'rgba(242,240,233,0.55)'
    ctx.font = '500 28px Inter, system-ui, sans-serif'
    ctx.fillText('Feel the Music · vibeify.github.io', S / 2, S - 40)

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('no blob')
    const file = new File(
      [blob],
      `vibeify-${cleanTitle(track.title).replace(/[^\w-]+/g, '-').slice(0, 40) || 'song'}.png`,
      { type: 'image/png' },
    )
    if (navigator.canShare?.({ files: [file] })) {
      const result = await nativeShare({
        files: [file],
        title: 'VIBEIFY',
        text: `${trackShareText(track)} ${trackShareUrl(track)}`,
      })
      if (result !== 'unsupported') return
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = file.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    toast('Share card downloaded')
  } catch {
    toast('Could not create share card')
  }
}
