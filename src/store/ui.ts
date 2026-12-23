import { create } from 'zustand'
import type { Track } from '../types'
import { uid } from '../utils/format'

export interface Toast { id: string; message: string }

interface UiState {
  toasts: Toast[]
  toast: (message: string) => void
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
}

export const useUi = create<UiState>((set) => ({
  toasts: [],
  toast: (message) => {
    const id = uid()
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message }] }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 2800)
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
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
}))
