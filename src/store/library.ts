import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Album, Playlist, Track } from '../types'
import { normTitle, sanitizeTrack, sanitizeTracks, uid } from '../utils/format'
import { safeJSONStorage } from '../utils/storage'

export const sameSong = (a: Track, b: Track) =>
  !!a && !!b &&
  (a.id === b.id ||
    (normTitle(a.title) === normTitle(b.title) &&
      (a.artist || '').toLowerCase().split(/[^a-z]+/).some(
        (w) => w.length > 2 && (b.artist || '').toLowerCase().includes(w),
      )))

interface LibraryState {
  liked: Track[]
  savedAlbums: Album[]
  followedArtists: string[]
  playlists: Playlist[]
  recent: Track[]
  searchHistory: string[]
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
  pushSearch: (q: string) => void
  removeSearch: (q: string) => void
  clearSearchHistory: () => void
}

export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => ({
      liked: [],
      savedAlbums: [],
      followedArtists: [],
      playlists: [],
      recent: [],
      searchHistory: [],
      isLiked: (t) => get().liked.some((x) => sameSong(x, t)),
      toggleLike: (t) => {
        if (!sanitizeTrack(t)) return false
        const exists = get().isLiked(t)
        set((s) => ({
          liked: exists ? s.liked.filter((x) => !sameSong(x, t)) : [t, ...s.liked],
        }))
        return !exists
      },
      toggleAlbum: (a) => {
        const exists = get().savedAlbums.some((x) => x.key === a.key)
        set((s) => ({
          savedAlbums: exists
            ? s.savedAlbums.filter((x) => x.key !== a.key)
            : [a, ...s.savedAlbums],
        }))
        return !exists
      },
      toggleFollow: (name) => {
        const exists = get().followedArtists.includes(name)
        set((s) => ({
          followedArtists: exists
            ? s.followedArtists.filter((x) => x !== name)
            : [name, ...s.followedArtists],
        }))
        return !exists
      },
      createPlaylist: (name, description = '') => {
        const p: Playlist = {
          id: uid(),
          name: name.trim().slice(0, 80) || 'Untitled playlist',
          description: description.slice(0, 300),
          tracks: [],
          createdAt: Date.now(),
        }
        set((s) => ({ playlists: [p, ...s.playlists] }))
        return p
      },
      createPlaylistWithTracks: (name, tracks, description = '') => {
        const p: Playlist = {
          id: uid(),
          name: name.trim().slice(0, 80) || 'Untitled playlist',
          description: description.slice(0, 300),
          tracks: [...tracks],
          createdAt: Date.now(),
        }
        set((s) => ({ playlists: [p, ...s.playlists] }))
        return p
      },
      renamePlaylist: (id, name, description) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === id ? { ...p, name: name.trim().slice(0, 80) || p.name, description: description.slice(0, 300) } : p,
          ),
        })),
      deletePlaylist: (id) =>
        set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) })),
      addToPlaylist: (id, t) => {
        const p = get().playlists.find((x) => x.id === id)
        if (!p || p.tracks.some((x) => sameSong(x, t))) return false
        set((s) => ({
          playlists: s.playlists.map((x) =>
            x.id === id ? { ...x, tracks: [...x.tracks, t] } : x,
          ),
        }))
        return true
      },
      removeFromPlaylist: (id, trackId) =>
        set((s) => ({
          playlists: s.playlists.map((x) =>
            x.id === id ? { ...x, tracks: x.tracks.filter((t) => t.id !== trackId) } : x,
          ),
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
        })),
      pushRecent: (t) => {
        if (!sanitizeTrack(t)) return
        set((s) => ({
          recent: [t, ...s.recent.filter((x) => !sameSong(x, t))].slice(0, 40),
        }))
      },
      clearRecent: () => set({ recent: [] }),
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
      storage: safeJSONStorage(),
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
          followedArtists: arr<string>(p.followedArtists).filter(
            (x) => typeof x === 'string' && x.trim(),
          ),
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
            .filter((x) => typeof x === 'string')
            .slice(0, 12),
        }
      },
    },
  ),
)
