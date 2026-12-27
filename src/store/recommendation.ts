import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Track } from '../types'
import { sameSong, sanitizeTrack, sanitizeTracks } from '../utils/format'
import { safeJSONStorage } from '../utils/storage'

export interface NotInterestedEntry {
  track: Track
  /** When the listener tapped "Not interested" (ms epoch) — drives decay. */
  at: number
}

/**
 * Recommendation controls, kept on this device only (localStorage via
 * zustand persist; never synced to Firebase). This is the user-facing
 * side of the recommender: explicit negative feedback, cold-start
 * taste picks, and the personalization on/off switch.
 */
interface RecommendationState {
  /** Off = recommendations ignore listening history and use trending. */
  personalized: boolean
  notInterested: NotInterestedEntry[]
  /** Artists picked in the cold-start taste picker (not Library follows). */
  tasteArtists: string[]
  tastePickerDismissed: boolean
  isNotInterested: (t: Track) => boolean
  /** Returns true when the track is now hidden, false when restored. */
  toggleNotInterested: (t: Track) => boolean
  removeNotInterested: (t: Track) => void
  setPersonalized: (v: boolean) => void
  setTasteArtists: (names: string[]) => void
  dismissTastePicker: () => void
  /** Clears feedback + taste picks; keeps the on/off choice itself. */
  clearRecommendationData: () => void
}

export const useRecommendation = create<RecommendationState>()(
  persist(
    (set, get) => ({
      personalized: true,
      notInterested: [],
      tasteArtists: [],
      tastePickerDismissed: false,
      isNotInterested: (t) =>
        get().notInterested.some((e) => e.track.id === t.id || sameSong(e.track, t)),
      toggleNotInterested: (t) => {
        if (!sanitizeTrack(t)) return false
        const exists = get().isNotInterested(t)
        set((s) => ({
          notInterested: exists
            ? s.notInterested.filter((e) => !(e.track.id === t.id || sameSong(e.track, t)))
            : [{ track: t, at: Date.now() }, ...s.notInterested].slice(0, 300),
        }))
        return !exists
      },
      removeNotInterested: (t) => {
        // No-op when absent (the common like path): an unconditional
        // set replaced the array, rewrote localStorage and rebuilt
        // the recommendation profile on every single like.
        if (!get().isNotInterested(t)) return
        set((s) => ({
          notInterested: s.notInterested.filter(
            (e) => !(e.track.id === t.id || sameSong(e.track, t)),
          ),
        }))
      },
      setPersonalized: (v) => set({ personalized: v === true }),
      setTasteArtists: (names) =>
        set({
          tasteArtists: [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 12),
          tastePickerDismissed: true,
        }),
      dismissTastePicker: () => set({ tastePickerDismissed: true }),
      clearRecommendationData: () =>
        set({ notInterested: [], tasteArtists: [], tastePickerDismissed: false }),
    }),
    {
      name: 'vibeify-recommendation',
      storage: safeJSONStorage({ throttleMs: 800 }),
      partialize: (s) => ({
        personalized: s.personalized,
        notInterested: s.notInterested,
        tasteArtists: s.tasteArtists,
        tastePickerDismissed: s.tastePickerDismissed,
      }) as RecommendationState,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<RecommendationState>
        const entries = Array.isArray(p.notInterested) ? p.notInterested : []
        const notInterested: NotInterestedEntry[] = []
        for (const e of entries.slice(0, 300)) {
          const track = sanitizeTracks([e?.track])[0]
          if (track) {
            notInterested.push({
              track,
              at: Number.isFinite(e?.at) && (e.at as number) > 0 ? (e.at as number) : Date.now(),
            })
          }
        }
        return {
          ...current,
          personalized: p.personalized !== false,
          notInterested,
          tasteArtists: (Array.isArray(p.tasteArtists) ? p.tasteArtists : [])
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .slice(0, 12),
          tastePickerDismissed: p.tastePickerDismissed === true,
        }
      },
    },
  ),
)
