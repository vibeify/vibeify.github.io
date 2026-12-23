import { create } from 'zustand'
import { useUi } from '../store/ui'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const INSTALL_DISMISS_KEY = 'vibeify:install-dismissed-at'
const INSTALL_REMIND_MS = 14 * 24 * 60 * 60 * 1000

function installDismissedRecently() {
  try {
    const at = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || 0)
    return Number.isFinite(at) && Date.now() - at < INSTALL_REMIND_MS
  } catch {
    return false
  }
}

interface PwaState {
  installEvent: BeforeInstallPromptEvent | null
  installed: boolean
  installDismissed: boolean
  updateAvailable: boolean
  promptInstall: () => Promise<boolean>
  dismissInstall: () => void
  /** Reload into the waiting service-worker version. */
  applyUpdate: () => void
}

export const usePwa = create<PwaState>((set, get) => ({
  installEvent: null,
  installDismissed: typeof window !== 'undefined' && installDismissedRecently(),
  updateAvailable: false,
  dismissInstall: () => {
    try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())) } catch { /* private mode */ }
    set({ installDismissed: true })
  },
  installed:
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true),
  applyUpdate: () => window.location.reload(),
  promptInstall: async () => {
    const event = get().installEvent
    if (!event) return false
    try {
      await event.prompt()
      const choice = await event.userChoice
      set({ installEvent: null, installed: choice.outcome === 'accepted' })
      return choice.outcome === 'accepted'
    } catch {
      set({ installEvent: null })
      return false
    }
  },
}))

let initialized = false

/** Register the service worker (production only) + capture install prompt. */
export function initPwa() {
  if (initialized || typeof window === 'undefined') return
  initialized = true

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    usePwa.setState({ installEvent: e as BeforeInstallPromptEvent })
  })
  window.addEventListener('appinstalled', () =>
    usePwa.setState({ installEvent: null, installed: true, installDismissed: false }),
  )

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  // BASE_URL is / — the app is served from the root of vibeify.github.io,
  // so the SW scope is the whole origin. Hash routing means every route is the same document.
  const swUrl = `${import.meta.env.BASE_URL}sw.js`
  const register = () => {
    navigator.serviceWorker
      .register(swUrl, { scope: import.meta.env.BASE_URL })
      .then((reg) => {
        // Pick up new versions promptly; the SW itself skipWaiting+claims.
        void reg.update().catch(() => {})
        const notifyUpdate = () => {
          if (usePwa.getState().updateAvailable) return
          usePwa.setState({ updateAvailable: true })
          useUi.getState().toast('New version of VIBEIFY is ready', {
            actionLabel: 'Refresh',
            duration: 12000,
            onAction: () => window.location.reload(),
          })
        }
        // A waiting worker, or one that finishes installing while an old
        // controller runs the page, means an update is ready to apply.
        if (reg.waiting && navigator.serviceWorker.controller) notifyUpdate()
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing
          if (!worker) return
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) notifyUpdate()
          })
        })
      })
      .catch(() => {
        /* PWA is progressive enhancement — never break the app */
      })
  }
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}
