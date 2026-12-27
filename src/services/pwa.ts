import { create } from 'zustand'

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
  /** True while the Add-to-Home-Screen instructions modal is open. */
  installHelpOpen: boolean
  setInstallHelpOpen: (open: boolean) => void
  /**
   * Install button entry point: native install prompt when the
   * browser offers one, otherwise the instructions modal (iOS
   * Safari / unsupported). Never an APK download.
   */
  requestInstall: () => Promise<void>
  dismissInstall: () => void
  /** Reload into the waiting service-worker version. */
  applyUpdate: () => void
}

export const usePwa = create<PwaState>((set, get) => ({
  installEvent: null,
  installHelpOpen: false,
  setInstallHelpOpen: (open) => set({ installHelpOpen: open }),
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
  requestInstall: async () => {
    if (get().installed) return
    if (get().installEvent) {
      await get().promptInstall()
    } else {
      set({ installHelpOpen: true })
    }
  },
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

/** Capture install prompt + remove any old service worker. */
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

  // Our own shell service worker (public/sw.js): cache-first hashed
  // assets + network-first navigation, so repeat visits start
  // instantly but a new deploy is still seen immediately. It also
  // replaces the old third-party ad worker at the same scope.
  // Registered after load/idle so it never competes with first paint.
  if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
    const register = () =>
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          // A new worker installing while an old one controls the
          // page means a deploy landed: surface the same Refresh
          // affordance Settings already shows (no forced reload
          // mid-song). skipWaiting in sw.js activates it at once;
          // the reload is what picks up the new shell/assets.
          reg.addEventListener('updatefound', () => {
            const worker = reg.installing
            if (!worker) return
            worker.addEventListener('statechange', () => {
              if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                usePwa.setState({ updateAvailable: true })
              }
            })
          })
          // Long-lived tabs (installed PWA) re-check for a new
          // worker when they come back to the foreground.
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void reg.update().catch(() => {})
          })
        })
        .catch(() => {})
    if (document.readyState === 'complete') {
      if (window.requestIdleCallback) window.requestIdleCallback(register, { timeout: 4000 })
      else setTimeout(register, 1500)
    } else {
      window.addEventListener('load', () => setTimeout(register, 800), { once: true })
    }
  }

  // Update detection without a service worker: remember this build's
  // hashed entry asset, then re-check the served index.html when the
  // tab becomes visible again (and every 30 min). A different entry
  // hash means a newer deploy is live, so Settings can offer Refresh.
  const bootEntry = document
    .querySelector<HTMLScriptElement>('script[type="module"][src]')
    ?.getAttribute('src')
  if (!bootEntry) return
  let checking = false
  const checkForUpdate = async () => {
    if (checking || usePwa.getState().updateAvailable) return
    checking = true
    try {
      const res = await fetch(`${window.location.pathname}`, {
        cache: 'no-store',
        headers: { Accept: 'text/html' },
      })
      if (!res.ok) return
      const html = await res.text()
      const match = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)
        ?? html.match(/<script[^>]+src="([^"]+)"[^>]+type="module"/)
      if (match && match[1] !== bootEntry) {
        usePwa.setState({ updateAvailable: true })
      }
    } catch {
      /* offline — try again on next visibility change */
    } finally {
      checking = false
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForUpdate()
  })
  window.setInterval(() => void checkForUpdate(), 30 * 60 * 1000)
}
