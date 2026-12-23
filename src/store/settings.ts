import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeJSONStorage } from '../utils/storage'

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

/** Word-by-word lyrics flash animation styles (Settings → Lyrics animation). */
export type LyricsFlashStyle =
  | 'light-sweep'
  | 'karaoke'
  | 'pill'
  | 'neon'
  | 'underline'
  | 'bounce'
  | 'wave'
  | 'letter'
  | 'minimal'

export const LYRICS_FLASH_STYLES: { id: LyricsFlashStyle; label: string; hint: string }[] = [
  { id: 'light-sweep', label: 'Light Sweep', hint: 'Light travels across the word' },
  { id: 'karaoke', label: 'Karaoke Fill', hint: 'Colour sweeps through the word' },
  { id: 'pill', label: 'Pill Glow', hint: 'Cobalt pill behind the word' },
  { id: 'neon', label: 'Neon', hint: 'Soft pulsing glow' },
  { id: 'underline', label: 'Underline', hint: 'Line grows under the word' },
  { id: 'bounce', label: 'Bounce', hint: 'Gentle spring pop' },
  { id: 'wave', label: 'Wave', hint: 'Letters ripple up' },
  { id: 'letter', label: 'Letter Flash', hint: 'Letters light up one by one' },
  { id: 'minimal', label: 'Minimal', hint: 'Just bright and bold' },
]

interface SettingsState {
  /** When the queue ends, keep playing similar songs automatically. */
  autoplaySimilar: boolean
  /** Volume fade out/in seconds on track change (0 = off, max 8). */
  crossfadeSec: number
  /** Playback speed multiplier. */
  speed: number
  /** Lyrics word-flash animation style. */
  lyricsFlashStyle: LyricsFlashStyle
  setAutoplaySimilar: (v: boolean) => void
  setCrossfadeSec: (v: number) => void
  setSpeed: (v: number) => void
  setLyricsFlashStyle: (v: LyricsFlashStyle) => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      autoplaySimilar: true,
      crossfadeSec: 0,
      speed: 1,
      lyricsFlashStyle: 'light-sweep',
      setAutoplaySimilar: (v) => set({ autoplaySimilar: v }),
      setCrossfadeSec: (v) => set({ crossfadeSec: Math.min(8, Math.max(0, v)) }),
      setSpeed: (v) => set({ speed: v }),
      setLyricsFlashStyle: (v) => set({ lyricsFlashStyle: v }),
    }),
    { name: 'vibeify-settings', storage: safeJSONStorage() },
  ),
)
