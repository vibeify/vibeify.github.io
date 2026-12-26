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
  /** Plays per local day, key yyyy-mm-dd (last ~60 days). */
  byDay: Record<string, number>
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
      byDay: {},
      recordPlay: (t) => {
        if (!t?.id || !t.title) return
        set((s) => {
          const artist = leadArtist(t)
          const prev = s.byTrack[t.id]
          const prevA = s.byArtist[artist]
          const day = new Date()
          const dayKey = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
          const byDay = { ...s.byDay, [dayKey]: (s.byDay[dayKey] || 0) + 1 }
          const dayKeys = Object.keys(byDay).sort()
          for (const k of dayKeys.slice(0, Math.max(0, dayKeys.length - 60))) delete byDay[k]
          // Bound storage: keep the 500 most-played tracks/artists.
          // Totals are tracked separately and stay exact after pruning.
          const prune = <T extends { plays: number; seconds: number }>(m: Record<string, T>) => {
            const keys = Object.keys(m)
            if (keys.length <= 500) return m
            const keep = new Set(
              keys.sort((a, b) => m[b].plays - m[a].plays || m[b].seconds - m[a].seconds).slice(0, 500),
            )
            return Object.fromEntries(Object.entries(m).filter(([k]) => keep.has(k)))
          }
          return {
            byDay,
            totalPlays: s.totalPlays + 1,
            byTrack: prune({
              ...s.byTrack,
              [t.id]: {
                id: t.id,
                title: cleanTitle(t.title),
                artist,
                artwork: t.artwork,
                plays: (prev?.plays || 0) + 1,
                seconds: prev?.seconds || 0,
              },
            }),
            byArtist: prune({
              ...s.byArtist,
              [artist]: {
                name: artist,
                plays: (prevA?.plays || 0) + 1,
                seconds: prevA?.seconds || 0,
              },
            }),
          }
        })
      },
      recordSeconds: (t, seconds) => {
        // Cap a single flush: a slept tab / clock jump must not credit
        // hours of listening. Player flushes every ~5s, so 120 is generous.
        if (!t?.id || !Number.isFinite(seconds) || seconds <= 0) return
        seconds = Math.min(seconds, 120)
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
      reset: () => set({ totalPlays: 0, totalSeconds: 0, byTrack: {}, byArtist: {}, byDay: {} }),
    }),
    {
      name: 'vibeify-stats',
      // Seconds flush every ~5s while playing; coalesce the (large)
      // stats serialization to 15s, flushed on pagehide/tab-hidden.
      storage: safeJSONStorage({ throttleMs: 15_000 }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<StatsState>
        const num = (v: unknown) => (Number.isFinite(v) && (v as number) >= 0 ? (v as number) : 0)
        const entries = (v: unknown) =>
          v && typeof v === 'object' && !Array.isArray(v)
            ? Object.entries(v as Record<string, unknown>)
            : []
        const byTrack: Record<string, TrackStat> = {}
        for (const [k, v] of entries(p.byTrack).slice(-500)) {
          if (!v || typeof v !== 'object') continue
          const t = v as Partial<TrackStat>
          if (typeof t.title !== 'string') continue
          byTrack[k] = {
            id: typeof t.id === 'string' ? t.id : k,
            title: t.title,
            artist: typeof t.artist === 'string' ? t.artist : '',
            artwork: typeof t.artwork === 'string' ? t.artwork : '',
            plays: num(t.plays),
            seconds: num(t.seconds),
          }
        }
        const byArtist: Record<string, ArtistStat> = {}
        for (const [k, v] of entries(p.byArtist).slice(-500)) {
          if (!v || typeof v !== 'object') continue
          const a = v as Partial<ArtistStat>
          byArtist[k] = {
            name: typeof a.name === 'string' && a.name ? a.name : k,
            plays: num(a.plays),
            seconds: num(a.seconds),
          }
        }
        const byDay: Record<string, number> = {}
        for (const [k, v] of entries(p.byDay).sort(([a], [b]) => a.localeCompare(b)).slice(-60)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && num(v) > 0) byDay[k] = num(v)
        }
        return {
          ...current,
          byDay,
          totalPlays: num(p.totalPlays),
          totalSeconds: num(p.totalSeconds),
          byTrack,
          byArtist,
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
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s'
  if (seconds < 60) return `${Math.floor(seconds)}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`
  const h = seconds / 3600
  return `${h >= 10 ? Math.round(h) : h.toFixed(1)} hrs`
}

/** Last 7 days (oldest first) for the weekly plays chart. */
export const weeklyPlays = (s: StatsState): { label: string; plays: number; today: boolean }[] => {
  const out: { label: string; plays: number; today: boolean }[] = []
  const now = new Date()
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    out.push({
      label: d.toLocaleDateString('en-IN', { weekday: 'narrow' }),
      plays: s.byDay[key] || 0,
      today: i === 0,
    })
  }
  return out
}
