import { loadFirebase } from './firebase'
import { emptyMeta, sameSong, useLibrary, type LibraryMeta } from '../store/library'
import type { Album, Playlist, Track } from '../types'
import { sanitizeTracks } from '../utils/format'
import { cleanPlaylistDescription, cleanPlaylistName, cleanText, safeHttpsUrl } from '../utils/validate'

/**
 * Library sync to Firebase Realtime Database.
 *
 * Shape: users/{uid}/library = { liked, playlists, followedArtists,
 * savedAlbums, recent, meta, updatedAt }
 *
 * Logged out: nothing here runs — the library lives in localStorage
 * exactly as before. Logged in: on login we pull the remote library and
 * merge, then push local changes back debounced.
 *
 * Merge is last-writer-wins PER COLLECTION using meta timestamps, so a
 * deletion (unlike, unfollow, playlist delete) on one device propagates
 * instead of being resurrected by a union merge. Legacy data with no
 * timestamps on either side still union-merges, so a guest library is
 * never lost on first login. Trade-off: simultaneous edits to the same
 * collection on two devices keep the newer side whole.
 */

interface RemoteLibrary {
  liked: Track[]
  playlists: Playlist[]
  followedArtists: string[]
  savedAlbums: Album[]
  recent: Track[]
  meta: LibraryMeta
  updatedAt?: number
}

/** RTDB may return arrays as objects with numeric keys — normalize. */
function toArray<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v.filter(Boolean) as T[]
  if (v && typeof v === 'object')
    return Object.values(v as Record<string, T>).filter(Boolean)
  return []
}

function sanitize(remote: Partial<RemoteLibrary> | null): RemoteLibrary {
  const playlists = toArray<Playlist>(remote?.playlists).slice(0, 200)
    .filter((p) => p && typeof p.id === 'string' && p.id)
    .map((p) => ({
      id: p.id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 80) : 'Untitled playlist',
      description: typeof p.description === 'string' ? p.description.slice(0, 300) : '',
      // RTDB may hand arrays back as numeric-keyed objects.
      tracks: sanitizeTracks(toArray(p.tracks)),
      createdAt: Number.isFinite(p.createdAt) ? p.createdAt : Date.now(),
    }))
  return {
    liked: sanitizeTracks(toArray(remote?.liked)).slice(0, 2000),
    playlists,
    followedArtists: toArray<string>(remote?.followedArtists).filter(
      (s) => typeof s === 'string' && s.trim(),
    ),
    recent: sanitizeTracks(toArray(remote?.recent)).slice(0, 40),
    meta: (() => {
      const m = (remote?.meta ?? {}) as Partial<LibraryMeta>
      const n = (v: unknown) => (Number.isFinite(v) && (v as number) > 0 ? (v as number) : 0)
      return {
        liked: n(m.liked), playlists: n(m.playlists),
        followedArtists: n(m.followedArtists), savedAlbums: n(m.savedAlbums),
        recent: n(m.recent),
      }
    })(),
    savedAlbums: toArray<Album>(remote?.savedAlbums)
      .filter((a) => a && typeof a.key === 'string' && typeof a.title === 'string')
      .map((a) => ({
        key: a.key,
        title: a.title,
        artist: typeof a.artist === 'string' ? a.artist : '',
        artwork: typeof a.artwork === 'string' ? a.artwork : '',
        tracks: sanitizeTracks(toArray(a.tracks)),
      })),
  }
}

function unionTracks(a: Track[], b: Track[]): Track[] {
  const out = [...a]
  for (const t of b) if (!out.some((x) => sameSong(x, t))) out.push(t)
  return out
}

function mergePlaylists(local: Playlist[], remote: Playlist[]): Playlist[] {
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

function snapshot(): RemoteLibrary {
  const s = useLibrary.getState()
  // Bounded + sanitised at the write boundary: a corrupt/huge local
  // library must never be pushed wholesale into RTDB (quota abuse of
  // the user's own node, and one bad field rejecting the whole set).
  return {
    liked: sanitizeTracks(s.liked).slice(0, 2000),
    playlists: s.playlists.slice(0, 200).map((p) => ({
      id: cleanText(p.id, 200) || 'playlist',
      name: cleanPlaylistName(p.name),
      description: cleanPlaylistDescription(p.description),
      tracks: sanitizeTracks(p.tracks).slice(0, 1000),
      createdAt: Number.isFinite(p.createdAt) ? p.createdAt : Date.now(),
    })),
    followedArtists: s.followedArtists
      .map((a) => cleanText(a, 120))
      .filter(Boolean)
      .slice(0, 500),
    savedAlbums: s.savedAlbums.slice(0, 200).map((a) => ({
      key: cleanText(a.key, 300),
      title: cleanText(a.title, 300, 'Album'),
      artist: cleanText(a.artist, 300),
      artwork: safeHttpsUrl(a.artwork),
      tracks: sanitizeTracks(a.tracks).slice(0, 500),
    })),
    recent: sanitizeTracks(s.recent).slice(0, 40),
    meta: s.meta ?? emptyMeta(),
    updatedAt: Date.now(),
  }
}

/** Which side wins a collection: newer meta, legacy (0/0) = union. */
function pick<T>(local: T[], remote: T[], localAt: number, remoteAt: number, union: (a: T[], b: T[]) => T[]): T[] {
  // A zero stamp means "never edited since timestamps existed" (legacy or
  // guest data). Union then, so first login never loses either side; the
  // merged push stamps both sides and LWW applies from then on. An empty
  // side with a real stamp is a deliberate deletion and wins via LWW.
  if (localAt === 0 || remoteAt === 0) {
    if (!local.length) return remoteAt > 0 || !remote.length ? remote : local
    if (!remote.length) return localAt > 0 || !local.length ? local : remote
    return union(local, remote)
  }
  if (remoteAt > localAt) return remote
  if (localAt > remoteAt) return local
  return union(local, remote) // same stamp: identical or clock-tied, union is safe
}

let applyingRemote = false
let pushTimer: ReturnType<typeof setTimeout> | null = null
let pushDueAt = 0
// Ref fingerprint of the last successful push: library actions are
// immutable, so identical collection refs = identical content. This
// replaces JSON.stringify-ing the whole library on every push just
// to dedupe it.
let lastPushedRefs: unknown[] | null = null
const refsOf = () => {
  const s = useLibrary.getState()
  return [s.liked, s.playlists, s.followedArtists, s.savedAlbums, s.recent, s.meta]
}
let syncErrorNotified = false
let onSyncError: ((message: string) => void) | null = null
let activeUid: string | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retryAttempt = 0

/** Bounded exponential backoff for a failed push (5s, 15s, 45s, 2m cap). */
export function syncRetryDelayMs(attempt: number): number {
  return Math.min(120000, 5000 * Math.pow(3, Math.max(0, attempt)))
}

function scheduleRetry(uid: string) {
  if (retryTimer || activeUid !== uid) return
  const delay = syncRetryDelayMs(retryAttempt++)
  retryTimer = setTimeout(() => {
    retryTimer = null
    void pushNow(uid)
  }, delay)
}

export function setSyncErrorHandler(fn: (message: string) => void) {
  onSyncError = fn
}

async function pushNow(uid: string) {
  // Account switched / logged out while a push was queued: never write
  // this device's library into the previous account.
  if (activeUid !== uid) return
  const refs = refsOf()
  if (lastPushedRefs && refs.every((r, i) => r === lastPushedRefs![i])) return
  const data = snapshot()
  try {
    const [{ db }, { ref, set }] = await Promise.all([
      loadFirebase(),
      import('firebase/database'),
    ])
    await set(ref(db, `users/${uid}/library`), data)
    lastPushedRefs = refs
    syncErrorNotified = false
    retryAttempt = 0
  } catch {
    // Offline/failed pushes used to wait for the NEXT library edit —
    // a like made offline might never reach the cloud. Retry with
    // backoff (and immediately on the browser 'online' event below);
    // refs are unchanged, so the retry pushes the same snapshot.
    scheduleRetry(uid)
    if (!syncErrorNotified) {
      syncErrorNotified = true
      onSyncError?.(
        'Library sync failed. Your music is still saved on this device.',
      )
    }
  }
}

/** Pull remote library, merge with local, push the merged result. */
export async function pullAndMerge(uid: string): Promise<void> {
  activeUid = uid
  let remote: RemoteLibrary
  try {
    const [{ db }, { get, ref }] = await Promise.all([
      loadFirebase(),
      import('firebase/database'),
    ])
    const snap = await get(ref(db, `users/${uid}/library`))
    remote = sanitize(snap.exists() ? (snap.val() as Partial<RemoteLibrary>) : null)
  } catch {
    onSyncError?.(
      'Could not load your cloud library. Continuing with this device’s library.',
    )
    return
  }
  if (activeUid !== uid) return // signed out / switched mid-pull

  const local = useLibrary.getState()
  const lm = local.meta ?? emptyMeta()
  const rm = remote.meta
  const meta: LibraryMeta = {
    liked: Math.max(lm.liked, rm.liked),
    playlists: Math.max(lm.playlists, rm.playlists),
    followedArtists: Math.max(lm.followedArtists, rm.followedArtists),
    savedAlbums: Math.max(lm.savedAlbums, rm.savedAlbums),
    recent: Math.max(lm.recent, rm.recent),
  }
  applyingRemote = true
  try {
    useLibrary.setState({
      liked: pick(local.liked, remote.liked, lm.liked, rm.liked, unionTracks),
      playlists: pick(local.playlists, remote.playlists, lm.playlists, rm.playlists, mergePlaylists),
      followedArtists: pick(
        local.followedArtists, remote.followedArtists, lm.followedArtists, rm.followedArtists,
        (a, b) => [...a, ...b.filter((x) => !a.some((y) => y.toLowerCase() === x.toLowerCase()))],
      ),
      savedAlbums: pick(
        local.savedAlbums, remote.savedAlbums, lm.savedAlbums, rm.savedAlbums,
        (a, b) => [...a, ...b.filter((x) => !a.some((y) => y.key === x.key))],
      ),
      recent: pick(local.recent, remote.recent, lm.recent, rm.recent,
        (a, b) => unionTracks(a, b).slice(0, 40)),
      meta,
    })
  } finally {
    applyingRemote = false
  }
  lastPushedRefs = null // force push of merged state
  await pushNow(uid)
}

let unsubscribe: (() => void) | null = null
let flushHandler: (() => void) | null = null
let onlineHandler: (() => void) | null = null

/** Start debounced push-on-change for this user. Returns a stop function. */
export function startSync(uid: string): () => void {
  stopSync()
  activeUid = uid
  unsubscribe = useLibrary.subscribe((state, prev) => {
    if (applyingRemote) return
    if (
      state.liked === prev.liked &&
      state.playlists === prev.playlists &&
      state.followedArtists === prev.followedArtists &&
      state.savedAlbums === prev.savedAlbums &&
      state.recent === prev.recent
    )
      return
    // Explicit edits (like/playlist/follow/album) push after 1.2s.
    // Recent-only churn (every song start) coalesces for 8s — it
    // used to upload the ENTIRE library 1.2s after every play.
    const explicit =
      state.liked !== prev.liked ||
      state.playlists !== prev.playlists ||
      state.followedArtists !== prev.followedArtists ||
      state.savedAlbums !== prev.savedAlbums
    const dueAt = Date.now() + (explicit ? 1200 : 8000)
    // Never let a later recent-only change postpone an explicit push.
    if (pushTimer && pushDueAt <= dueAt) return
    if (pushTimer) clearTimeout(pushTimer)
    pushDueAt = dueAt
    pushTimer = setTimeout(() => {
      pushTimer = null
      void pushNow(uid)
    }, Math.max(0, dueAt - Date.now()))
  })
  // Best-effort flush when the tab is hidden/closed inside the
  // coalesce window (Firebase queues the write; not guaranteed).
  const flushOnHide = () => {
    if (document.visibilityState !== 'hidden' || !pushTimer) return
    clearTimeout(pushTimer)
    pushTimer = null
    void pushNow(uid)
  }
  flushHandler = flushOnHide
  document.addEventListener('visibilitychange', flushOnHide)
  // Connectivity back: flush a queued/failed push now, not at the
  // next edit or backoff tick.
  const onOnline = () => {
    if (activeUid !== uid) return
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
    retryAttempt = 0
    void pushNow(uid)
  }
  onlineHandler = onOnline
  window.addEventListener('online', onOnline)
  return stopSync
}

export function stopSync() {
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = null
  pushDueAt = 0
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  retryAttempt = 0
  unsubscribe?.()
  unsubscribe = null
  if (flushHandler) document.removeEventListener('visibilitychange', flushHandler)
  flushHandler = null
  if (onlineHandler) window.removeEventListener('online', onlineHandler)
  onlineHandler = null
  lastPushedRefs = null
  activeUid = null
}

/** Delete this user's cloud library node (account deletion). */
export async function deleteCloudLibrary(uid: string): Promise<void> {
  stopSync()
  const [{ db }, { ref, remove }] = await Promise.all([
    loadFirebase(),
    import('firebase/database'),
  ])
  await remove(ref(db, `users/${uid}`))
}
