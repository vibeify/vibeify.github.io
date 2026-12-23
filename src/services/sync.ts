import { loadFirebase } from './firebase'
import { sameSong, useLibrary } from '../store/library'
import type { Album, Playlist, Track } from '../types'
import { sanitizeTracks } from '../utils/format'

/**
 * Library sync to Firebase Realtime Database.
 *
 * Shape: users/{uid}/library = { liked, playlists, followedArtists,
 * savedAlbums, updatedAt }
 *
 * Logged out: nothing here runs — the library lives in localStorage
 * exactly as before. Logged in: on login we pull the remote library and
 * merge (union, no duplicates), then push local changes back debounced.
 */

interface RemoteLibrary {
  liked: Track[]
  playlists: Playlist[]
  followedArtists: string[]
  savedAlbums: Album[]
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
  const playlists = toArray<Playlist>(remote?.playlists)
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
    liked: sanitizeTracks(toArray(remote?.liked)),
    playlists,
    followedArtists: toArray<string>(remote?.followedArtists).filter(
      (s) => typeof s === 'string' && s.trim(),
    ),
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
  return {
    liked: s.liked,
    playlists: s.playlists,
    followedArtists: s.followedArtists,
    savedAlbums: s.savedAlbums,
    updatedAt: Date.now(),
  }
}

let applyingRemote = false
let pushTimer: ReturnType<typeof setTimeout> | null = null
let lastPushed = ''
let syncErrorNotified = false
let onSyncError: ((message: string) => void) | null = null

export function setSyncErrorHandler(fn: (message: string) => void) {
  onSyncError = fn
}

async function pushNow(uid: string) {
  const data = snapshot()
  const json = JSON.stringify({ ...data, updatedAt: 0 })
  if (json === lastPushed) return
  try {
    const [{ db }, { ref, set }] = await Promise.all([
      loadFirebase(),
      import('firebase/database'),
    ])
    await set(ref(db, `users/${uid}/library`), data)
    lastPushed = json
    syncErrorNotified = false
  } catch {
    if (!syncErrorNotified) {
      syncErrorNotified = true
      onSyncError?.(
        'Library sync failed. Your music is still saved on this device.',
      )
    }
  }
}

/** Pull remote library, merge union with local, push the merged result. */
export async function pullAndMerge(uid: string): Promise<void> {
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

  const local = useLibrary.getState()
  applyingRemote = true
  try {
    useLibrary.setState({
      liked: unionTracks(local.liked, remote.liked),
      playlists: mergePlaylists(local.playlists, remote.playlists),
      followedArtists: [
        ...local.followedArtists,
        ...remote.followedArtists.filter((a) => !local.followedArtists.includes(a)),
      ],
      savedAlbums: [
        ...local.savedAlbums,
        ...remote.savedAlbums.filter(
          (a) => !local.savedAlbums.some((x) => x.key === a.key),
        ),
      ],
    })
  } finally {
    applyingRemote = false
  }
  lastPushed = '' // force push of merged state
  await pushNow(uid)
}

let unsubscribe: (() => void) | null = null

/** Start debounced push-on-change for this user. Returns a stop function. */
export function startSync(uid: string): () => void {
  stopSync()
  unsubscribe = useLibrary.subscribe((state, prev) => {
    if (applyingRemote) return
    if (
      state.liked === prev.liked &&
      state.playlists === prev.playlists &&
      state.followedArtists === prev.followedArtists &&
      state.savedAlbums === prev.savedAlbums
    )
      return
    if (pushTimer) clearTimeout(pushTimer)
    pushTimer = setTimeout(() => void pushNow(uid), 1200)
  })
  return stopSync
}

export function stopSync() {
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = null
  unsubscribe?.()
  unsubscribe = null
  lastPushed = ''
}
