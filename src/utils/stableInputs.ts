/**
 * Play-stability helpers.
 *
 * Playing a song writes recent/history + stats. If Home or the
 * recommendation profile rebuilds from those writes, every row
 * recomputes, the reco bundle refetches and swaps, and the whole
 * page visibly refreshes/shuffles under the listener (reported
 * 2026-12-26: "song play karne par pura home page refresh").
 *
 * Rule: play-driven data (recent, totalPlays, stats seconds) is
 * read fresh only when a deliberate taste signal changes (like,
 * follow, playlist, saved album, not-interested, taste picker,
 * personalization toggle, account change) or on next mount.
 * It never triggers a rebuild by itself.
 */

export interface TasteSignalInputs {
  liked: unknown
  followedArtists: unknown
  playlists: unknown
  savedAlbums: unknown
  notInterested: unknown
  tasteArtists: unknown
  personalized: boolean
}

/** True only when a deliberate taste signal changed identity. */
export function tasteSignalsChanged(
  prev: TasteSignalInputs | null,
  next: TasteSignalInputs,
): boolean {
  if (!prev) return true
  return (
    prev.liked !== next.liked ||
    prev.followedArtists !== next.followedArtists ||
    prev.playlists !== next.playlists ||
    prev.savedAlbums !== next.savedAlbums ||
    prev.notInterested !== next.notInterested ||
    prev.tasteArtists !== next.tasteArtists ||
    prev.personalized !== next.personalized
  )
}

export interface LibrarySnapshot<T> {
  uid: string | null
  recent: T[]
  liked: T[]
  savedAlbums: unknown[]
  followedArtists: string[]
}

/**
 * Home rows are built from a mount-time snapshot of library data.
 * The snapshot refreshes only when the signed-in account changes
 * (login/logout/cloud-sync identity), never because a song played
 * and pushed itself into `recent`.
 */
export function shouldRefreshSnapshot(
  snapshotUid: string | null,
  currentUid: string | null,
): boolean {
  return snapshotUid !== currentUid
}

/**
 * How long a deliberate taste signal waits before recommendations
 * rebuild. A like must feel instant: rebuilding the taste profile,
 * refetching pools and recomputing every Home row on the click froze
 * the page. Likes/follows/playlists therefore coalesce for several
 * seconds and rebuild on idle; explicit hide/personalize choices act
 * sooner. The bundle on screen stays put meanwhile.
 */
export function tasteRefreshDelayMs(changed: {
  liked?: boolean
  followedArtists?: boolean
  playlists?: boolean
  savedAlbums?: boolean
  notInterested?: boolean
  tasteArtists?: boolean
  personalized?: boolean
}): number {
  if (changed.notInterested || changed.tasteArtists || changed.personalized) return 1200
  if (changed.liked || changed.followedArtists || changed.playlists || changed.savedAlbums) return 5000
  return 0
}

/**
 * Coalescing deferred runner: repeated schedule() calls collapse into
 * one run after the quiet delay (never earlier than the soonest
 * requested deadline), executed via the injected idle scheduler.
 * Pure/timer-injectable so tests can prove a burst of likes causes
 * exactly one rebuild, and none synchronously.
 */
export function createDeferredRefresher(opts: {
  run: () => void
  idle?: (cb: () => void) => () => void
  now?: () => number
}) {
  const now = opts.now ?? Date.now
  let timer: ReturnType<typeof setTimeout> | null = null
  let cancelIdle: (() => void) | null = null
  let dueAt = 0
  const clear = () => {
    if (timer) clearTimeout(timer)
    timer = null
    cancelIdle?.()
    cancelIdle = null
    dueAt = 0
  }
  return {
    schedule(delayMs: number) {
      const due = now() + Math.max(0, delayMs)
      // An earlier pending deadline wins: a like must not postpone a
      // hide/personalize refresh that is already due sooner.
      if (timer && dueAt <= due) return
      if (timer) clearTimeout(timer)
      dueAt = due
      timer = setTimeout(() => {
        timer = null
        dueAt = 0
        if (opts.idle) cancelIdle = opts.idle(() => { cancelIdle = null; opts.run() })
        else opts.run()
      }, Math.max(0, due - now()))
    },
    cancel: clear,
    get pending() { return timer !== null || cancelIdle !== null },
  }
}

/** Playback failure never advances the queue (Krishna: auto-skip rok do). */
export function failureAdvancesQueue(): boolean {
  return false
}

/** 'ended' advances exactly once, only at the genuine end. */
export function shouldAdvanceOnEnded(opts: {
  guardKey: string
  lastGuardKey: string
  duration: number
  currentTime: number
  loadInFlight: boolean
  transitioning: boolean
}): boolean {
  if (opts.loadInFlight || opts.transitioning) return false
  if (opts.guardKey && opts.guardKey === opts.lastGuardKey) return false
  if (Number.isFinite(opts.duration) && opts.duration > 0 && opts.duration - opts.currentTime > 2) return false
  return true
}
