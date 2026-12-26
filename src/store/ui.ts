import { create } from 'zustand'
import type { Track } from '../types'
import { uid } from '../utils/format'

export interface Toast {
  id: string
  message: string
  actionLabel?: string
  onAction?: () => void
}

export interface ToastOptions {
  actionLabel?: string
  onAction?: () => void
  duration?: number
}

interface UiState {
  toasts: Toast[]
  toast: (message: string, options?: ToastOptions) => void
  dismiss: (id: string) => void
  playlistPickerTrack: Track | null
  openPlaylistPicker: (t: Track) => void
  closePlaylistPicker: () => void
  createPlaylistOpen: boolean
  setCreatePlaylistOpen: (open: boolean) => void
  authOpen: boolean
  setAuthOpen: (open: boolean) => void
  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void
  shortcutsOpen: boolean
  setShortcutsOpen: (open: boolean) => void
  aboutOpen: boolean
  setAboutOpen: (open: boolean) => void
  /** True while the install banner is on screen, so toasts can
   *  stack above it instead of overlapping it. */
  installBannerVisible: boolean
  setInstallBannerVisible: (visible: boolean) => void
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const MAX_TOASTS = 3

export const useUi = create<UiState>((set, get) => ({
  toasts: [],
  toast: (message, options) => {
    const text = message.trim().slice(0, 160)
    if (!text) return
    // Dedupe: repeating the same toast refreshes it instead of stacking.
    const existing = get().toasts.find((t) => t.message === text)
    const id = existing?.id ?? uid()
    const toast: Toast = { id, message: text, actionLabel: options?.actionLabel, onAction: options?.onAction }
    set((s) => ({
      toasts: [...s.toasts.filter((t) => t.id !== id), toast].slice(-MAX_TOASTS),
    }))
    const old = timers.get(id)
    if (old) clearTimeout(old)
    timers.set(
      id,
      setTimeout(() => get().dismiss(id), options?.duration ?? (options?.actionLabel ? 6000 : 2800)),
    )
  },
  dismiss: (id) => {
    const timer = timers.get(id)
    if (timer) clearTimeout(timer)
    timers.delete(id)
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
  playlistPickerTrack: null,
  openPlaylistPicker: (t) => set({ playlistPickerTrack: t }),
  closePlaylistPicker: () => set({ playlistPickerTrack: null }),
  createPlaylistOpen: false,
  setCreatePlaylistOpen: (open) => set({ createPlaylistOpen: open }),
  authOpen: false,
  setAuthOpen: (open) => set({ authOpen: open }),
  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  shortcutsOpen: false,
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  aboutOpen: false,
  setAboutOpen: (open) => set({ aboutOpen: open }),
  installBannerVisible: false,
  setInstallBannerVisible: (visible) => set({ installBannerVisible: visible }),
}))
