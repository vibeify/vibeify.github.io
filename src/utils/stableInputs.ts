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
