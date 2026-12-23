import { create } from 'zustand'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface PwaState {
  installEvent: BeforeInstallPromptEvent | null
  installed: boolean
  promptInstall: () => Promise<boolean>
}

export const usePwa = create<PwaState>((set, get) => ({
  installEvent: null,
  installed:
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true),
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
    usePwa.setState({ installEvent: null, installed: true }),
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
      })
      .catch(() => {
        /* PWA is progressive enhancement — never break the app */
      })
  }
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}
