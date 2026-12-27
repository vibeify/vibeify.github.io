import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Album, Playlist, Track } from '../types'
import { normTitle, sanitizeTrack, sanitizeTracks, uid } from '../utils/format'
import { safeJSONStorage } from '../utils/storage'
import { cleanPlaylistDescription, cleanPlaylistName, cleanText } from '../utils/validate'
import { useRecommendation } from './recommendation'

const GENERIC_NAME_WORDS = new Set([
  'singh', 'kumar', 'khan', 'sharma', 'verma', 'yadav', 'ali', 'das', 'roy',
  'the', 'feat', 'ft', 'and',
])
const creditTokens = (artist: string) =>
  (artist || '')
    .toLowerCase()
    .split(',')
    .map((c) => c.split(/[^a-z0-9]+/).filter((w) => w.length > 1))

/**
 * Same recording? Exact id, or same normalised title plus a genuinely
 * shared artist credit. A single shared surname ("…Singh" vs "…Singh")
 * used to merge different singers' songs with the same title, which made
 * liking one song mark another as liked — now a shared credit needs two
 * matching name words, or one distinctive (non-generic) word.
 */
export const sameSong = (a: Track, b: Track) => {
  if (!a || !b) return false
  if (a.id && a.id === b.id) return true
  const title = normTitle(a.title)
  if (!title || title !== normTitle(b.title)) return false
  for (const ca of creditTokens(a.artist)) {
    for (const cb of creditTokens(b.artist)) {
      const shared = ca.filter((w) => cb.includes(w))
      if (shared.length >= 2) return true
      if (shared.length === 1 && !GENERIC_NAME_WORDS.has(shared[0]) && shared[0].length > 2)
        return true
    }
  }
  return false
}

/** Per-collection last-modified stamps, used by cloud sync (LWW merge). */
export interface LibraryMeta {
  liked: number
  playlists: number
  followedArtists: number
  savedAlbums: number
  recent: number
}
export const emptyMeta = (): LibraryMeta => ({
  liked: 0, playlists: 0, followedArtists: 0, savedAlbums: 0, recent: 0,
})

export const LIBRARY_CAPS = { liked: 1000, playlists: 100, playlistTracks: 500, followedArtists: 500, savedAlbums: 500 }

interface LibraryState {
  liked: Track[]
  savedAlbums: Album[]
  followedArtists: string[]
  playlists: Playlist[]
  recent: Track[]
  searchHistory: string[]
  meta: LibraryMeta
  isLiked: (t: Track) => boolean
  toggleLike: (t: Track) => boolean
  toggleAlbum: (a: Album) => boolean
  toggleFollow: (name: string) => boolean
  createPlaylist: (name: string, description?: string) => Playlist
  createPlaylistWithTracks: (name: string, tracks: Track[], description?: string) => Playlist
  renamePlaylist: (id: string, name: string, description: string) => void
  deletePlaylist: (id: string) => void
  addToPlaylist: (id: string, t: Track) => boolean
  removeFromPlaylist: (id: string, trackId: string) => void
  reorderPlaylist: (id: string, from: number, to: number) => void
  pushRecent: (t: Track) => void
  clearRecent: () => void
  removeRecent: (id: string) => void
  pushSearch: (q: string) => void
  removeSearch: (q: string) => void
  clearSearchHistory: () => void
}

const likedIndexCache = new WeakMap<
  Track[],
  { ids: Set<string>; byTitle: Map<string, Track[]> }
>()

export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => ({
      liked: [],
      savedAlbums: [],
      followedArtists: [],
      playlists: [],
      recent: [],
      searchHistory: [],
      meta: emptyMeta(),
      // Indexed lookup: every visible TrackRow runs this selector on
      // every library change, and liked can hold 1000 songs — a linear
      // sameSong scan per row was O(rows x liked) regex work per play /
      // like. The index is cached per liked-array identity (zustand
      // only replaces that array when liked itself changes) and exact
      // semantics are preserved: id hit, else sameSong confirmation
      // only among tracks sharing the normalised title (a necessary
      // condition in sameSong above).
      isLiked: (t) => {
        const liked = get().liked
        let idx = likedIndexCache.get(liked)
        if (!idx) {
          idx = { ids: new Set(), byTitle: new Map() }
          for (const x of liked) {
            if (x.id) idx.ids.add(x.id)
            const key = normTitle(x.title)
            const bucket = idx.byTitle.get(key)
            if (bucket) bucket.push(x)
            else idx.byTitle.set(key, [x])
          }
          likedIndexCache.set(liked, idx)
        }
        if (t.id && idx.ids.has(t.id)) return true
        const bucket = idx.byTitle.get(normTitle(t.title))
        return !!bucket && bucket.some((x) => sameSong(x, t))
      },
      toggleLike: (t) => {
        if (!sanitizeTrack(t)) return false
        const exists = get().isLiked(t)
        // Liking overrides an earlier "Not interested" for this song.
        if (!exists) useRecommendation.getState().removeNotInterested(t)
        set((s) => ({
          liked: exists
            ? s.liked.filter((x) => !sameSong(x, t))
            : [t, ...s.liked].slice(0, LIBRARY_CAPS.liked),
          meta: { ...s.meta, liked: Date.now() },
        }))
        return !exists
      },
      toggleAlbum: (a) => {
        if (!a?.key) return false
        const exists = get().savedAlbums.some((x) => x.key === a.key)
        set((s) => ({
          savedAlbums: exists
            ? s.savedAlbums.filter((x) => x.key !== a.key)
            : [{ ...a, tracks: sanitizeTracks(a.tracks) }, ...s.savedAlbums].slice(0, LIBRARY_CAPS.savedAlbums),
          meta: { ...s.meta, savedAlbums: Date.now() },
        }))
        return !exists
      },
      toggleFollow: (name) => {
        const clean = cleanText(name, 120)
        if (!clean) return false
        // Case-insensitive: "arijit singh" and "Arijit Singh" are one follow.
        const exists = get().followedArtists.some(
          (x) => x.toLowerCase() === clean.toLowerCase(),
        )
        set((s) => ({
          followedArtists: exists
            ? s.followedArtists.filter((x) => x.toLowerCase() !== clean.toLowerCase())
            : [clean, ...s.followedArtists].slice(0, LIBRARY_CAPS.followedArtists),
          meta: { ...s.meta, followedArtists: Date.now() },
        }))
        return !exists
      },
      createPlaylist: (name, description = '') => {
        const p: Playlist = {
          id: uid(),
          name: cleanPlaylistName(name),
          description: description.slice(0, 300),
          tracks: [],
          createdAt: Date.now(),
        }
        set((s) => ({ playlists: [p, ...s.playlists].slice(0, LIBRARY_CAPS.playlists), meta: { ...s.meta, playlists: Date.now() } }))
        return p
      },
      createPlaylistWithTracks: (name, tracks, description = '') => {
        const p: Playlist = {
          id: uid(),
          name: cleanPlaylistName(name),
          description: description.slice(0, 300),
          // Imported/generated lists are untrusted: sanitize + dedupe + cap.
          tracks: sanitizeTracks(tracks)
            .filter((t, i, all) => all.findIndex((x) => sameSong(x, t)) === i)
            .slice(0, LIBRARY_CAPS.playlistTracks),
          createdAt: Date.now(),
        }
        set((s) => ({ playlists: [p, ...s.playlists].slice(0, LIBRARY_CAPS.playlists), meta: { ...s.meta, playlists: Date.now() } }))
        return p
      },
      renamePlaylist: (id, name, description) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === id ? { ...p, name: cleanText(name, 80) || p.name, description: cleanPlaylistDescription(description) } : p,
          ),
          meta: { ...s.meta, playlists: Date.now() },
        })),
      deletePlaylist: (id) =>
        set((s) => ({
          playlists: s.playlists.filter((p) => p.id !== id),
          meta: { ...s.meta, playlists: Date.now() },
        })),
      addToPlaylist: (id, t) => {
        const p = get().playlists.find((x) => x.id === id)
        if (!p || !sanitizeTrack(t) || p.tracks.length >= LIBRARY_CAPS.playlistTracks) return false
        if (p.tracks.some((x) => sameSong(x, t))) return false
        useRecommendation.getState().removeNotInterested(t)
        set((s) => ({
          playlists: s.playlists.map((x) =>
            x.id === id ? { ...x, tracks: [...x.tracks, t] } : x,
          ),
          meta: { ...s.meta, playlists: Date.now() },
        }))
        return true
      },
      removeFromPlaylist: (id, trackId) =>
        set((s) => ({
          playlists: s.playlists.map((x) =>
            x.id === id ? { ...x, tracks: x.tracks.filter((t) => t.id !== trackId) } : x,
          ),
          meta: { ...s.meta, playlists: Date.now() },
        })),
      reorderPlaylist: (id, from, to) =>
        set((s) => ({
          playlists: s.playlists.map((p) => {
            if (p.id !== id) return p
            if (
              !Number.isInteger(from) || !Number.isInteger(to) ||
              from < 0 || to < 0 || from >= p.tracks.length || to >= p.tracks.length
            ) return p
            const tracks = [...p.tracks]
            const [moved] = tracks.splice(from, 1)
            tracks.splice(to, 0, moved)
            return { ...p, tracks }
          }),
          meta: { ...s.meta, playlists: Date.now() },
        })),
      pushRecent: (t) => {
        if (!sanitizeTrack(t)) return
        set((s) => ({
          recent: [t, ...s.recent.filter((x) => !sameSong(x, t))].slice(0, 40),
          meta: { ...s.meta, recent: Date.now() },
        }))
      },
      clearRecent: () => set((s) => ({ recent: [], meta: { ...s.meta, recent: Date.now() } })),
      removeRecent: (id) =>
        set((s) => ({
          recent: s.recent.filter((t) => t.id !== id),
          meta: { ...s.meta, recent: Date.now() },
        })),
      pushSearch: (q) => {
        const v = q.trim().slice(0, 120)
        if (!v) return
        set((s) => ({
          searchHistory: [v, ...s.searchHistory.filter((x) => x.toLowerCase() !== v.toLowerCase())].slice(0, 12),
        }))
      },
      removeSearch: (q) =>
        set((s) => ({ searchHistory: s.searchHistory.filter((x) => x.toLowerCase() !== q.toLowerCase()) })),
      clearSearchHistory: () => set({ searchHistory: [] }),
    }),
    {
      name: 'vibeify-library',
      // Throttled: a like used to JSON.stringify the WHOLE library
      // (liked + every playlist + saved albums) and write localStorage
      // synchronously inside the click. Writes now coalesce for
      // 800ms and flush on pagehide/tab-hidden, so nothing is lost.
      storage: safeJSONStorage({ throttleMs: 800 }),
      partialize: (s) => ({
        liked: s.liked,
        savedAlbums: s.savedAlbums,
        followedArtists: s.followedArtists,
        playlists: s.playlists,
        recent: s.recent,
        searchHistory: s.searchHistory,
        meta: s.meta,
      }) as LibraryState,
      // Shape-validate persisted data: wrong types fall back to empty
      // collections instead of crashing renders.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<LibraryState>
        const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
        return {
          ...current,
          liked: sanitizeTracks(p.liked),
          savedAlbums: arr<Album>(p.savedAlbums)
            .filter((x) => x && typeof x.key === 'string' && typeof x.title === 'string')
            .map((x) => ({
              key: x.key,
              title: x.title,
              artist: typeof x.artist === 'string' ? x.artist : '',
              artwork: typeof x.artwork === 'string' ? x.artwork : '',
              tracks: sanitizeTracks(x.tracks),
            })),
          followedArtists: arr<string>(p.followedArtists)
            .filter((x) => typeof x === 'string' && x.trim())
            .filter((x, i, all) => all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
            .slice(0, LIBRARY_CAPS.followedArtists),
          playlists: arr<Playlist>(p.playlists)
            .filter((x) => x && typeof x.id === 'string' && x.id)
            .map((x) => ({
              id: x.id,
              name: typeof x.name === 'string' && x.name.trim() ? x.name.slice(0, 80) : 'Untitled playlist',
              description: typeof x.description === 'string' ? x.description.slice(0, 300) : '',
              tracks: sanitizeTracks(x.tracks),
              createdAt: Number.isFinite(x.createdAt) ? x.createdAt : Date.now(),
            })),
          recent: sanitizeTracks(p.recent).slice(0, 40),
          searchHistory: arr<string>(p.searchHistory)
            .filter((x) => typeof x === 'string' && x.trim())
            .slice(0, 12),
          meta: (() => {
            const m = (p.meta ?? {}) as Partial<LibraryMeta>
            const n = (v: unknown) => (Number.isFinite(v) && (v as number) > 0 ? (v as number) : 0)
            return {
              liked: n(m.liked), playlists: n(m.playlists),
              followedArtists: n(m.followedArtists), savedAlbums: n(m.savedAlbums),
              recent: n(m.recent),
            }
          })(),
        }
      },
    },
  ),
)
