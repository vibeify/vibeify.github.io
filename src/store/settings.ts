import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeJSONStorage } from '../utils/storage'

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

/** Streaming audio quality (Settings → Audio quality). */
export type AudioQuality = 'normal' | 'medium' | 'high'

export const AUDIO_QUALITIES: { id: AudioQuality; label: string; kbps: number; hint: string }[] = [
  { id: 'normal', label: 'Normal', kbps: 96, hint: '96 kbps · Data saver' },
  { id: 'medium', label: 'Medium', kbps: 160, hint: '160 kbps · Balanced' },
  { id: 'high', label: 'High', kbps: 320, hint: '320 kbps · Best sound' },
]

export const QUALITY_KBPS: Record<AudioQuality, number> = {
  normal: 96,
  medium: 160,
  high: 320,
}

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
  /** Streaming audio quality. */
  audioQuality: AudioQuality
  setAutoplaySimilar: (v: boolean) => void
  setCrossfadeSec: (v: number) => void
  setSpeed: (v: number) => void
  setLyricsFlashStyle: (v: LyricsFlashStyle) => void
  setAudioQuality: (v: AudioQuality) => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      autoplaySimilar: true,
      crossfadeSec: 0,
      speed: 1,
      lyricsFlashStyle: 'light-sweep',
      audioQuality: 'high',
      setAutoplaySimilar: (v) => set({ autoplaySimilar: v }),
      setCrossfadeSec: (v) => set({ crossfadeSec: Math.min(8, Math.max(0, v)) }),
      setSpeed: (v) => set({ speed: v }),
      setLyricsFlashStyle: (v) => set({ lyricsFlashStyle: v }),
      setAudioQuality: (v) => set({ audioQuality: v }),
    }),
    {
      name: 'vibeify-settings',
      storage: safeJSONStorage(),
      // Validate persisted values so corrupt/tampered storage can't put
      // the player into an impossible state.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SettingsState>
        const styles = LYRICS_FLASH_STYLES.map((s) => s.id)
        return {
          ...current,
          autoplaySimilar: typeof p.autoplaySimilar === 'boolean' ? p.autoplaySimilar : current.autoplaySimilar,
          crossfadeSec: Number.isFinite(p.crossfadeSec)
            ? Math.min(8, Math.max(0, p.crossfadeSec as number))
            : current.crossfadeSec,
          speed: (SPEEDS as readonly number[]).includes(p.speed as number) ? (p.speed as number) : 1,
          lyricsFlashStyle: styles.includes(p.lyricsFlashStyle as LyricsFlashStyle)
            ? (p.lyricsFlashStyle as LyricsFlashStyle)
            : current.lyricsFlashStyle,
          audioQuality: AUDIO_QUALITIES.some((q) => q.id === p.audioQuality)
            ? (p.audioQuality as AudioQuality)
            : current.audioQuality,
        }
      },
    },
  ),
)
