import type { Playlist, Track } from '../types'
import { mergeTrackCopies, sameSong } from './format.ts'

/**
 * Pure library-sync merge logic, extracted from services/sync.ts so
 * conflict/deletion behaviour is unit-testable without Firebase.
 *
 * Merge is last-writer-wins PER COLLECTION using meta timestamps, so a
 * deletion (unlike, unfollow, playlist delete) on one device propagates
 * instead of being resurrected by a union merge. Legacy data with no
 * timestamps still union-merges, so a guest library is never lost on
 * first login.
 */

export function unionTracks(a: Track[], b: Track[]): Track[] {
  const out = [...a]
  for (const t of b) {
    const at = out.findIndex((x) => sameSong(x, t))
    // Merge duplicate copies so a stale 0:30 preview duration from
    // one device cannot outlive the real full duration from another.
    if (at >= 0) out[at] = mergeTrackCopies(out[at], t)
    else out.push(t)
  }
  return out
}

export function mergePlaylists(local: Playlist[], remote: Playlist[]): Playlist[] {
  const out = local.map((p) => ({ ...p, tracks: [...p.tracks] }))
  for (const rp of remote) {
    const existing = out.find((p) => p.id === rp.id)
    if (existing) {
      existing.tracks = unionTracks(existing.tracks, rp.tracks)
      if (!existing.description && rp.description)
        existing.description = rp.description
    } else {
      out.push(rp)
    }
  }
  return out
}

/** Which side wins a collection: newer meta, legacy (0) = union. */
export function pickCollection<T>(
  local: T[],
  remote: T[],
  localAt: number,
  remoteAt: number,
  union: (a: T[], b: T[]) => T[],
): T[] {
  // A zero stamp means "never edited since timestamps existed" (legacy
  // or guest data). Union then, so first login never loses either
  // side; the merged push stamps both sides and LWW applies from then
  // on. An empty side WITH a real stamp is a deliberate deletion and
  // wins over a legacy side. Both sides legacy: union (an empty side
  // must not wipe the other side's data).
  if (localAt === 0 && remoteAt === 0) return union(local, remote)
  if (localAt === 0 || remoteAt === 0) {
    if (!local.length) return remoteAt > 0 || !remote.length ? remote : local
    if (!remote.length) return localAt > 0 || !local.length ? local : remote
    return union(local, remote)
  }
  if (remoteAt > localAt) return remote
  if (localAt > remoteAt) return local
  return union(local, remote) // same stamp: identical or clock-tied, union is safe
}

/** Bounded exponential backoff for a failed push (5s, 15s, 45s, 2m cap). */
export function syncRetryDelayMs(attempt: number): number {
  return Math.min(120000, 5000 * Math.pow(3, Math.max(0, attempt)))
}
