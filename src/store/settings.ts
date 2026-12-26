import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeJSONStorage } from '../utils/storage'

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

/** Streaming audio quality (Settings → Audio quality). */
export type AudioQuality = 'normal' | 'medium' | 'high'

export const AUDIO_QUALITIES: { id: AudioQuality; label: string; kbps: number; hint: string }[] = [
  { id: 'normal', label: 'Normal', kbps: 96, hint: 'Data saver' },
  { id: 'medium', label: 'Medium', kbps: 160, hint: 'Balanced' },
  { id: 'high', label: 'High', kbps: 320, hint: 'HD · Best sound' },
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
  | 'aurora'
  | 'spotlight'
  | 'rise'
  | 'letter'

export const LYRICS_FLASH_STYLES: { id: LyricsFlashStyle; label: string; hint: string }[] = [
  { id: 'light-sweep', label: 'Light Sweep', hint: 'Apple-style white fill follows the vocal' },
  { id: 'karaoke', label: 'Karaoke Fill', hint: 'Cobalt colour sweeps through the word' },
  { id: 'aurora', label: 'Aurora', hint: 'Soft flowing gradient light' },
  { id: 'spotlight', label: 'Spotlight', hint: 'Warm glow blooms behind the word' },
  { id: 'rise', label: 'Rise', hint: 'Word rises into focus' },
  { id: 'letter', label: 'Letter Flash', hint: 'Letters light up one by one' },
]

export type AccentTheme = 'cobalt' | 'emerald' | 'amber' | 'rose' | 'violet'
export const ACCENT_THEMES: { id: AccentTheme; label: string; color: string; bright: string; deep: string }[] = [
  { id: 'cobalt', label: 'Cobalt', color: '#3454a1', bright: '#4a6fc4', deep: '#2a4484' },
  { id: 'emerald', label: 'Emerald', color: '#0f7a5c', bright: '#17a37c', deep: '#0a5c45' },
  { id: 'amber', label: 'Amber', color: '#b45309', bright: '#d97706', deep: '#92400e' },
  { id: 'rose', label: 'Rose', color: '#be3455', bright: '#e04a6d', deep: '#962845' },
  { id: 'violet', label: 'Violet', color: '#6d4fc2', bright: '#8b6fe0', deep: '#543a9c' },
]
export function applyAccent(id: AccentTheme) {
  const t = ACCENT_THEMES.find((x) => x.id === id) || ACCENT_THEMES[0]
  const r = document.documentElement
  r.dataset.accent = t.id
  r.style.setProperty('--color-cobalt', t.color)
  r.style.setProperty('--color-cobalt-bright', t.bright)
  r.style.setProperty('--accent-deep', t.deep)
}

export const LYRICS_SYNC_MIN = -3
export const LYRICS_SYNC_MAX = 3
/** Round to 0.25s steps and clamp — the granularity users can actually feel. */
export const clampSync = (v: number) =>
  Number.isFinite(v)
    ? Math.min(LYRICS_SYNC_MAX, Math.max(LYRICS_SYNC_MIN, Math.round(v * 4) / 4))
    : 0

export type ThemeMode = 'dark' | 'light' | 'system'
export const THEME_MODES: { id: ThemeMode; label: string }[] = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
]

let systemThemeQuery: MediaQueryList | null = null
/** Resolve + apply the colour theme. Dark stays the default cobalt look;
 *  Light only re-points the neutral palette variables (see index.css),
 *  the expanded player/lyrics stay dark like every major music app. */
export function applyTheme(mode: ThemeMode) {
  if (typeof document === 'undefined') return
  const light =
    mode === 'light' ||
    (mode === 'system' && window.matchMedia?.('(prefers-color-scheme: light)').matches)
  const r = document.documentElement
  r.dataset.theme = light ? 'light' : 'dark'
  r.style.colorScheme = light ? 'light' : 'dark'
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', light ? '#f4f3ee' : '#171817')
  // Follow OS changes live while in System mode (one listener, re-armed).
  if (systemThemeQuery) {
    systemThemeQuery.onchange = null
    systemThemeQuery = null
  }
  if (mode === 'system' && window.matchMedia) {
    systemThemeQuery = window.matchMedia('(prefers-color-scheme: light)')
    systemThemeQuery.onchange = () => applyTheme('system')
  }
}

export function applyReduceMotion(on: boolean) {
  if (typeof document === 'undefined') return
  if (on) document.documentElement.dataset.reduceMotion = 'true'
  else delete document.documentElement.dataset.reduceMotion
}

interface SettingsState {
  /** When the queue ends, keep playing similar songs automatically. */
  autoplaySimilar: boolean
  /** Overlapping blend between songs in seconds (0 = off, max 8). */
  crossfadeSec: number
  /** Preload the next song so track changes have no silent gap. */
  gapless: boolean
  /** Playback speed multiplier. */
  speed: number
  /** Lyrics word-flash animation style. */
  lyricsFlashStyle: LyricsFlashStyle
  /** Streaming audio quality. */
  audioQuality: AudioQuality
  /** Data Saver: lower stream quality, smaller artwork, no hover prefetch. */
  dataSaver: boolean
  accentTheme: AccentTheme
  /** Colour theme: dark (default), light, or follow the OS. */
  theme: ThemeMode
  /** Global lyrics timing offset in seconds (+ = lyrics shown earlier). */
  lyricsSyncOffsetSec: number
  /** Per-song lyrics timing offset in seconds, keyed by track id. */
  lyricsSyncBySong: Record<string, number>
  /** Calm UI: disable decorative animation (also honours OS setting). */
  reduceMotion: boolean
  setAutoplaySimilar: (v: boolean) => void
  setCrossfadeSec: (v: number) => void
  setGapless: (v: boolean) => void
  setSpeed: (v: number) => void
  setLyricsFlashStyle: (v: LyricsFlashStyle) => void
  setAudioQuality: (v: AudioQuality) => void
  setDataSaver: (v: boolean) => void
  setAccentTheme: (v: AccentTheme) => void
  setTheme: (v: ThemeMode) => void
  setLyricsSyncOffsetSec: (v: number) => void
  setLyricsSyncForSong: (trackId: string, v: number) => void
  setReduceMotion: (v: boolean) => void
  /** Back to defaults (keeps per-song lyrics sync offsets). */
  resetSettings: () => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      autoplaySimilar: true,
      crossfadeSec: 4,
      gapless: true,
      speed: 1,
      lyricsFlashStyle: 'light-sweep',
      audioQuality: 'high',
      dataSaver: false,
      accentTheme: 'cobalt',
      theme: 'dark',
      lyricsSyncOffsetSec: 0,
      lyricsSyncBySong: {},
      reduceMotion: false,
      setAutoplaySimilar: (v) => set({ autoplaySimilar: v === true }),
      setCrossfadeSec: (v) =>
        set({ crossfadeSec: Number.isFinite(v) ? Math.min(8, Math.max(0, v)) : 0 }),
      setGapless: (v) => set({ gapless: v === true }),
      setSpeed: (v) =>
        set({ speed: (SPEEDS as readonly number[]).includes(v) ? v : 1 }),
      setLyricsFlashStyle: (v) => {
        // Explicitly picking an animation style must actually show it:
        // turn the calm/reduce-motion override off, otherwise every style
        // silently collapsed to the same plain highlight in live lyrics.
        applyReduceMotion(false)
        set({
          lyricsFlashStyle: LYRICS_FLASH_STYLES.some((x) => x.id === v) ? v : 'light-sweep',
          reduceMotion: false,
        })
      },
      setAudioQuality: (v) =>
        set({ audioQuality: AUDIO_QUALITIES.some((q) => q.id === v) ? v : 'high' }),
      setDataSaver: (v) =>
        set((s) => ({
          dataSaver: v === true,
          // One tap: saver drops the stream to the light quality;
          // turning it off restores HD (unless a quality was chosen).
          audioQuality: v === true ? 'normal' : s.audioQuality === 'normal' ? 'high' : s.audioQuality,
        })),
      setAccentTheme: (v) => {
        const id = ACCENT_THEMES.some((t) => t.id === v) ? v : 'cobalt'
        applyAccent(id)
        set({ accentTheme: id })
      },
      setTheme: (v) => {
        const mode = THEME_MODES.some((t) => t.id === v) ? v : 'dark'
        applyTheme(mode)
        set({ theme: mode })
      },
      setLyricsSyncOffsetSec: (v) =>
        set({ lyricsSyncOffsetSec: clampSync(v) }),
      setReduceMotion: (v) => {
        applyReduceMotion(v === true)
        set({ reduceMotion: v === true })
      },
      resetSettings: () => {
        applyAccent('cobalt')
        applyTheme('dark')
        applyReduceMotion(false)
        set({
          autoplaySimilar: true, crossfadeSec: 4, gapless: true, speed: 1,
          lyricsFlashStyle: 'light-sweep', audioQuality: 'high', dataSaver: false,
          accentTheme: 'cobalt', theme: 'dark', lyricsSyncOffsetSec: 0, reduceMotion: false,
        })
      },
      setLyricsSyncForSong: (trackId, v) =>
        set((s) => {
          const next = { ...s.lyricsSyncBySong }
          const value = clampSync(v)
          if (value === 0) delete next[trackId]
          else next[trackId] = value
          // Keep storage bounded: only the most recent 200 songs.
          const keys = Object.keys(next)
          if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete next[k]
          return { lyricsSyncBySong: next }
        }),
    }),
    {
      name: 'vibeify-settings',
      storage: safeJSONStorage(),
      // Validate persisted values so corrupt/tampered storage can't put
      // the player into an impossible state.
      onRehydrateStorage: () => (state) => {
        if (state) {
          applyAccent(state.accentTheme)
          applyTheme(state.theme)
          applyReduceMotion(state.reduceMotion === true)
        }
      },
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SettingsState>
        const styles = LYRICS_FLASH_STYLES.map((s) => s.id)
        return {
          ...current,
          autoplaySimilar: typeof p.autoplaySimilar === 'boolean' ? p.autoplaySimilar : current.autoplaySimilar,
          crossfadeSec:
            p.gapless === undefined && (!Number.isFinite(p.crossfadeSec) || p.crossfadeSec === 0)
              ? 4 // one-time: crossfade arrived, turn the blend on
              : Number.isFinite(p.crossfadeSec)
                ? Math.min(8, Math.max(0, p.crossfadeSec as number))
                : current.crossfadeSec,
          gapless: typeof p.gapless === 'boolean' ? p.gapless : true,
          speed: (SPEEDS as readonly number[]).includes(p.speed as number) ? (p.speed as number) : 1,
          lyricsFlashStyle: styles.includes(p.lyricsFlashStyle as LyricsFlashStyle)
            ? (p.lyricsFlashStyle as LyricsFlashStyle)
            : current.lyricsFlashStyle,
          audioQuality: AUDIO_QUALITIES.some((q) => q.id === p.audioQuality)
            ? (p.audioQuality as AudioQuality)
            : current.audioQuality,
          dataSaver: p.dataSaver === true,
          accentTheme: ACCENT_THEMES.some((t) => t.id === p.accentTheme)
            ? (p.accentTheme as AccentTheme)
            : current.accentTheme,
          theme: THEME_MODES.some((t) => t.id === p.theme)
            ? (p.theme as ThemeMode)
            : current.theme,
          lyricsSyncOffsetSec: clampSync(p.lyricsSyncOffsetSec as number),
          reduceMotion: p.reduceMotion === true,
          lyricsSyncBySong:
            p.lyricsSyncBySong && typeof p.lyricsSyncBySong === 'object'
              ? Object.fromEntries(
                  Object.entries(p.lyricsSyncBySong as Record<string, unknown>)
                    .filter(([, v]) => Number.isFinite(v) && clampSync(v as number) !== 0)
                    .slice(-200)
                    .map(([k, v]) => [k, clampSync(v as number)]),
                )
              : {},
        }
      },
    },
  ),
)
