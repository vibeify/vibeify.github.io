import type { Track } from '../types'
import { cleanTitle, creditLine } from './format'

/** Canonical public origin — share links always point at the live site. */
export const SITE_URL = 'https://vibeify.github.io/'
export const SITE_TAGLINE =
  'VIBEIFY — Feel the Music. Free music streaming in HD with synced lyrics.'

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
  return `Listen to "${cleanTitle(track.title)}" by ${creditLine(track)} on VIBEIFY — free, HD with synced lyrics.`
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

/* ---------- Lyrics + Wrapped share cards (1080x1350, 4:5) ---------- */

async function shareCanvas(
  canvas: HTMLCanvasElement,
  filename: string,
  text: string,
  toast: (m: string) => void,
  doneMsg: string,
) {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('no blob')
  const file = new File([blob], filename, { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    const result = await nativeShare({ files: [file], title: 'VIBEIFY', text })
    if (result !== 'unsupported') return
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  toast(doneMsg)
}

function cardBase(ctx: CanvasRenderingContext2D, W: number, H: number) {
  ctx.fillStyle = '#171817'
  ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W / 2, 340, 60, W / 2, 340, 760)
  glow.addColorStop(0, 'rgba(52,84,161,0.9)')
  glow.addColorStop(1, 'rgba(23,24,23,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)
  const glow2 = ctx.createRadialGradient(W - 80, H - 160, 40, W - 80, H - 160, 520)
  glow2.addColorStop(0, 'rgba(74,111,196,0.45)')
  glow2.addColorStop(1, 'rgba(23,24,23,0)')
  ctx.fillStyle = glow2
  ctx.fillRect(0, 0, W, H)
}

function cardFooter(ctx: CanvasRenderingContext2D, W: number, H: number) {
  ctx.textAlign = 'center'
  ctx.fillStyle = '#8fb0e8'
  ctx.font = '800 36px Inter, system-ui, sans-serif'
  ctx.fillText('V I B E I F Y', W / 2, H - 92)
  ctx.fillStyle = 'rgba(242,240,233,0.55)'
  ctx.font = '500 29px Inter, system-ui, sans-serif'
  ctx.fillText('Feel the Music · vibeify.github.io', W / 2, H - 46)
}

/** Premium lyrics quote card: the lines you love, ready for status/story. */
export async function shareLyricsCard(track: Track, lines: string[], toast: (m: string) => void) {
  try {
    const clean = lines.map((l) => l.trim()).filter(Boolean).slice(0, 3)
    if (!clean.length) {
      toast('No lyrics line to share yet')
      return
    }
    const W = 1080
    const H = 1350
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    cardBase(ctx, W, H)

    // Artwork, small and centred up top (gradient fallback like song cards).
    const art = track.artwork?.startsWith('https://') ? await loadImage(track.artwork) : null
    const size = 300
    const x = (W - size) / 2
    const y = 110
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(x, y, size, size, 40)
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
      ctx.font = '700 150px Inter, system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('♪', W / 2, y + size / 2 + 6)
    }
    ctx.restore()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = '#8fb0e8'
    ctx.font = '800 30px Inter, system-ui, sans-serif'
    ctx.fillText('L Y R I C S', W / 2, 500)

    // The quote — shrink the type until every line fits the card.
    let fontSize = 64
    let wrapped: string[] = []
    while (fontSize >= 40) {
      ctx.font = `800 ${fontSize}px Inter, system-ui, sans-serif`
      wrapped = clean.flatMap((l) => wrapText(ctx, l, W - 170, 2))
      if (wrapped.length <= 6) break
      fontSize -= 6
    }
    ctx.fillStyle = '#f2f0e9'
    const lineH = fontSize * 1.28
    const quoteTop = 640
    wrapped.slice(0, 6).forEach((line, i) => ctx.fillText(line, W / 2, quoteTop + i * lineH))

    const metaY = Math.max(quoteTop + wrapped.slice(0, 6).length * lineH + 70, 1080)
    ctx.font = '700 42px Inter, system-ui, sans-serif'
    ctx.fillStyle = '#f2f0e9'
    ctx.fillText(wrapText(ctx, cleanTitle(track.title), W - 200, 1)[0] ?? '', W / 2, metaY)
    ctx.font = '500 34px Inter, system-ui, sans-serif'
    ctx.fillStyle = 'rgba(242,240,233,0.7)'
    ctx.fillText(wrapText(ctx, creditLine(track), W - 200, 1)[0] ?? '', W / 2, metaY + 52)

    cardFooter(ctx, W, H)
    await shareCanvas(
      canvas,
      `vibeify-lyrics-${cleanTitle(track.title).replace(/[^\w-]+/g, '-').slice(0, 40) || 'song'}.png`,
      `“${clean.join(' / ')}” — ${cleanTitle(track.title)} on VIBEIFY ${trackShareUrl(track)}`,
      toast,
      'Lyrics card downloaded',
    )
  } catch {
    toast('Could not create lyrics card')
  }
}

export interface WrappedData {
  minutes: number
  plays: number
  topArtist: string
  topTracks: { title: string; artist: string; plays: number }[]
}

/** Your VIBEIFY Wrapped as a shareable card. */
export async function shareWrappedCard(data: WrappedData, toast: (m: string) => void) {
  try {
    const W = 1080
    const H = 1350
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    cardBase(ctx, W, H)

    ctx.textAlign = 'center'
    ctx.fillStyle = '#8fb0e8'
    ctx.font = '800 34px Inter, system-ui, sans-serif'
    ctx.fillText('M Y   V I B E I F Y   W R A P P E D', W / 2, 150)

    ctx.fillStyle = '#f2f0e9'
    ctx.font = '800 190px Inter, system-ui, sans-serif'
    ctx.fillText(data.minutes.toLocaleString('en-IN'), W / 2, 400)
    ctx.font = '600 40px Inter, system-ui, sans-serif'
    ctx.fillStyle = 'rgba(242,240,233,0.75)'
    ctx.fillText(`minutes of music · ${data.plays.toLocaleString('en-IN')} songs played`, W / 2, 470)

    if (data.topArtist) {
      ctx.fillStyle = '#8fb0e8'
      ctx.font = '800 30px Inter, system-ui, sans-serif'
      ctx.fillText('T O P   A R T I S T', W / 2, 600)
      ctx.fillStyle = '#f2f0e9'
      ctx.font = '800 64px Inter, system-ui, sans-serif'
      ctx.fillText(wrapText(ctx, data.topArtist, W - 180, 1)[0] ?? '', W / 2, 680)
    }

    ctx.textAlign = 'left'
    ctx.fillStyle = '#8fb0e8'
    ctx.font = '800 30px Inter, system-ui, sans-serif'
    ctx.fillText('T O P   S O N G S', 110, 800)
    data.topTracks.slice(0, 5).forEach((t, i) => {
      const y = 880 + i * 76
      ctx.fillStyle = '#8fb0e8'
      ctx.font = '800 40px Inter, system-ui, sans-serif'
      ctx.fillText(String(i + 1), 110, y)
      ctx.fillStyle = '#f2f0e9'
      ctx.font = '700 40px Inter, system-ui, sans-serif'
      ctx.fillText(wrapText(ctx, t.title, 620, 1)[0] ?? '', 180, y)
      ctx.fillStyle = 'rgba(242,240,233,0.6)'
      ctx.font = '500 32px Inter, system-ui, sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(`${t.plays} plays`, W - 110, y)
      ctx.textAlign = 'left'
    })

    cardFooter(ctx, W, H)
    await shareCanvas(
      canvas,
      'vibeify-wrapped.png',
      `My VIBEIFY Wrapped: ${data.minutes.toLocaleString('en-IN')} minutes, top artist ${data.topArtist}. ${inviteUrl()}`,
      toast,
      'Wrapped card downloaded',
    )
  } catch {
    toast('Could not create Wrapped card')
  }
}
