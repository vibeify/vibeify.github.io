/**
 * Run `cb` when the browser is idle (after first paint / critical
 * work), but no later than `timeout` ms. Falls back to a plain timer
 * where requestIdleCallback is unavailable. Returns a cancel fn.
 * Used to keep heavy, non-critical work (Firebase SDK, presence)
 * off the first-load path.
 */
export function scheduleIdle(
  cb: () => void,
  { timeout = 4000, fallbackDelay = 3000 }: { timeout?: number; fallbackDelay?: number } = {},
): () => void {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    const id = window.requestIdleCallback(cb, { timeout })
    return () => window.cancelIdleCallback(id)
  }
  const t = setTimeout(cb, fallbackDelay)
  return () => clearTimeout(t)
}
