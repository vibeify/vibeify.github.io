/**
 * Spotify-style ad-break gate. The player asks before auto-advancing
 * to the next song; the AdBreakOverlay registers the handler that
 * actually shows the full-screen break and resolves when it ends or
 * is skipped. No handler / handler declines = music continues.
 */
type Handler = () => Promise<boolean>
let handler: Handler | null = null
let songsSinceAd = 0
// Single-flight: overlapping maybeAdBreak calls (e.g. 'ended' racing a
// manual skip) share one break instead of stacking overlays whose
// resolve callbacks would overwrite each other and hang next().
let inFlight: Promise<boolean> | null = null
// True while any full-screen ad card is open (break or daily modal),
// so keyboard shortcuts cannot drive the player underneath it.
let overlayCount = 0

export function registerAdBreakHandler(h: Handler | null) {
  handler = h
}

export function setAdOverlayOpen(open: boolean) {
  overlayCount = Math.max(0, overlayCount + (open ? 1 : -1))
}

export function isAdOverlayOpen(): boolean {
  return overlayCount > 0 || inFlight !== null
}

/** Count a finished song; true when a break is due and was shown. */
export async function maybeAdBreak(everySongs: number): Promise<boolean> {
  if (inFlight) return inFlight
  if (!handler || everySongs <= 0) return false
  songsSinceAd += 1
  if (songsSinceAd < everySongs) return false
  songsSinceAd = 0
  const run = handler
  inFlight = (async () => {
    try {
      return await run()
    } catch {
      return false
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}
