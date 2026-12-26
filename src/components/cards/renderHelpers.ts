import type { CSSProperties } from 'react'
import type { Track } from '../../types'

/**
 * Render-skip helpers for long lists. Parents rebuild queue/row arrays
 * whenever any input slice changes (e.g. Home's cross-row dedupe reruns
 * on every new recent play), so identity memo alone re-rendered every
 * card on screen. These comparators treat a queue as unchanged when it
 * holds the same songs (id + artwork) in the same order — playback by
 * id is unaffected — and ignore callback identity when the same row
 * (track + index + queue) keeps the same actions present, since those
 * closures only capture that row's ids.
 */
export const sameTrackList = (a?: Track[], b?: Track[]): boolean => {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i] && (a[i].id !== b[i].id || a[i].artwork !== b[i].artwork)) return false
  }
  return true
}
export const sameTrack = (a: Track, b: Track): boolean =>
  a === b ||
  (a.id === b.id && a.title === b.title && a.artist === b.artist &&
    a.artwork === b.artwork && a.duration === b.duration &&
    a.primaryArtist === b.primaryArtist)

/**
 * Virtualization-lite for fixed-height rows/cards: the browser skips
 * layout/paint of off-screen items while keeping them in the DOM
 * (find-in-page, accessibility tree and focus still reach them, unlike
 * windowing). `auto <size>` remembers the real rendered size after the
 * first paint, so the estimate only sizes never-yet-seen items — the
 * fixed-size estimate that shifted phone cards before is avoided.
 * Never applied to lyrics (variable wrapped line heights).
 */
export const cvRow: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: 'auto 64px' }
export const cvRowReason: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: 'auto 88px' }
export const cvCard: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: 'auto 260px' }


