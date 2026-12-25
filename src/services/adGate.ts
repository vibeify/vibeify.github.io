/**
 * Spotify-style ad-break gate. The player asks before auto-advancing
 * to the next song; the AdBreakOverlay registers the handler that
 * actually shows the full-screen break and resolves when it ends or
 * is skipped. No handler / handler declines = music continues.
 */
type Handler = () => Promise<boolean>
let handler: Handler | null = null
let songsSinceAd = 0
let overlayOpen = false
export function isAdOverlayOpen(): boolean { return overlayOpen }

export function registerAdBreakHandler(h: Handler | null) {
  handler = h
}

/** Count a finished song; true when a break is due and was shown. */
export async function maybeAdBreak(everySongs: number): Promise<boolean> {
  if (!handler || everySongs <= 0) return false
  songsSinceAd += 1
  if (songsSinceAd < everySongs) return false
  songsSinceAd = 0
  try {
    overlayOpen = true
    try { return await handler() } finally { overlayOpen = false }
  } catch {
    return false
  }
}
