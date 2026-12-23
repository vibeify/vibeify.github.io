import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Track } from '../types'
import { cleanTitle, leadArtist } from '../utils/format'
import { safeJSONStorage } from '../utils/storage'

export interface TrackStat {
  id: string
  title: string
  artist: string
  artwork: string
  plays: number
  seconds: number
}
export interface ArtistStat {
  name: string
  plays: number
  seconds: number
}

interface StatsState {
  totalPlays: number
  totalSeconds: number
  byTrack: Record<string, TrackStat>
  byArtist: Record<string, ArtistStat>
  recordPlay: (t: Track) => void
  recordSeconds: (t: Track, seconds: number) => void
  reset: () => void
}

/** Listening stats, persisted locally. Seconds are accumulated by the
 *  player in throttled chunks so this never writes on every tick. */
export const useStats = create<StatsState>()(
  persist(
    (set) => ({
      totalPlays: 0,
      totalSeconds: 0,
      byTrack: {},
      byArtist: {},
      recordPlay: (t) =>
        set((s) => {
          const artist = leadArtist(t)
          const prev = s.byTrack[t.id]
          const prevA = s.byArtist[artist]
          return {
            totalPlays: s.totalPlays + 1,
            byTrack: {
              ...s.byTrack,
              [t.id]: {
                id: t.id,
                title: cleanTitle(t.title),
                artist,
                artwork: t.artwork,
                plays: (prev?.plays || 0) + 1,
                seconds: prev?.seconds || 0,
              },
            },
            byArtist: {
              ...s.byArtist,
              [artist]: {
                name: artist,
                plays: (prevA?.plays || 0) + 1,
                seconds: prevA?.seconds || 0,
              },
            },
          }
        }),
      recordSeconds: (t, seconds) => {
        if (!Number.isFinite(seconds) || seconds <= 0) return
        set((s) => {
          const artist = leadArtist(t)
          const prev = s.byTrack[t.id]
          const prevA = s.byArtist[artist]
          return {
            totalSeconds: s.totalSeconds + seconds,
            byTrack: {
              ...s.byTrack,
              [t.id]: {
                id: t.id,
                title: cleanTitle(t.title),
                artist,
                artwork: t.artwork,
                plays: prev?.plays || 0,
                seconds: (prev?.seconds || 0) + seconds,
              },
            },
            byArtist: {
              ...s.byArtist,
              [artist]: {
                name: artist,
                plays: prevA?.plays || 0,
                seconds: (prevA?.seconds || 0) + seconds,
              },
            },
          }
        })
      },
      reset: () => set({ totalPlays: 0, totalSeconds: 0, byTrack: {}, byArtist: {} }),
    }),
    {
      name: 'vibeify-stats',
      storage: safeJSONStorage(),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<StatsState>
        const num = (v: unknown) => (Number.isFinite(v) && (v as number) >= 0 ? (v as number) : 0)
        const rec = <T,>(v: unknown): Record<string, T> =>
          v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : {}
        return {
          ...current,
          totalPlays: num(p.totalPlays),
          totalSeconds: num(p.totalSeconds),
          byTrack: rec(p.byTrack),
          byArtist: rec(p.byArtist),
        }
      },
    },
  ),
)

export const topTracks = (s: StatsState, n = 5): TrackStat[] =>
  Object.values(s.byTrack)
    .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
    .slice(0, n)

export const topArtists = (s: StatsState, n = 5): ArtistStat[] =>
  Object.values(s.byArtist)
    .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
    .slice(0, n)

export const fmtListening = (seconds: number): string => {
  if (seconds < 60) return `${Math.floor(seconds)}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`
  const h = seconds / 3600
  return `${h >= 10 ? Math.round(h) : h.toFixed(1)} hrs`
}
