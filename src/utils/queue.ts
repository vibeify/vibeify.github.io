import type { RepeatMode } from '../types'

/**
 * Pure queue decisions for the player, extracted so shuffle/repeat/
 * previous/seek behaviour is unit-testable without the audio engine.
 * The player store owns state and side effects; these only compute.
 */

/**
 * Index the player should advance to, or -1 to stop.
 * Repeat-one never advances (the caller replays). Shuffle picks a
 * random index other than the current one, avoiding recently heard
 * songs when the queue is big enough to allow it. `random` is
 * injectable for tests; production passes Math.random.
 */
export function nextQueueIndex(opts: {
  queueLength: number
  index: number
  shuffle: boolean
  repeat: RepeatMode
  /** songKey() of each queue entry, for recent-avoidance in shuffle. */
  queueKeys?: string[]
  /** songKey() of recently heard tracks, oldest first. */
  recentKeys?: string[]
  random?: () => number
}): number {
  const { queueLength, index, shuffle, repeat } = opts
  if (!queueLength || repeat === 'one') return -1
  if (shuffle && queueLength > 1) {
    const keys = opts.queueKeys || []
    const recent = new Set(
      (opts.recentKeys || []).slice(-Math.min(10, queueLength - 1)),
    )
    const pool = Array.from({ length: queueLength }, (_, i) => i).filter(
      (i) => i !== index && !recent.has(keys[i]),
    )
    const choices = pool.length
      ? pool
      : Array.from({ length: queueLength }, (_, i) => i).filter((i) => i !== index)
    const rand = (opts.random || Math.random)()
    const pick = choices[Math.floor(rand * choices.length)]
    return pick === undefined ? -1 : pick
  }
  if (index + 1 < queueLength) return index + 1
  return repeat === 'all' && queueLength > 1 ? 0 : -1
}

/** Previous index, wrapping from the first track to the last. */
export function prevQueueIndex(queueLength: number, index: number): number {
  if (!queueLength) return -1
  return index - 1 < 0 ? queueLength - 1 : index - 1
}

/**
 * Clamp a seek target into [0, duration - 0.25] so seeking to the very
 * end does not instantly trigger track-end. Unknown duration only
 * clamps the lower bound. Non-finite input returns 0.
 */
export function clampSeek(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds)) return 0
  return Math.max(
    0,
    Number.isFinite(duration) && duration > 0
      ? Math.min(seconds, Math.max(0, duration - 0.25))
      : seconds,
  )
}
