import { create } from 'zustand'
import { DATABASE_URL, loadFirebase } from '../services/firebase'
import { isAdminUser } from '../services/admin'
import { useAuth } from './auth'

/**
 * Remote site config (Firebase RTDB `config` node) — admin killer
 * switch + feature toggles, controlled from the Admin dashboard.
 *
 *   config/siteEnabled     false = maintenance screen for everyone
 *                          except the verified admin
 *   config/downloadForAll  true = download button for every listener
 *                          (default false = admin only, as before)
 *   config/adsEnabled      true = advertisement slots are shown
 *   config/dailyOneAd      true (with adsEnabled) = one ad on first
 *                          open of the day, then ad-free all day
 *   config/adsensePublisherId / adsenseSlotId
 *                          Google AdSense ids; while empty the ad
 *                          slots show a VIBEIFY house placeholder
 *
 * Read via RTDB REST (public-read in rules, no auth needed) and
 * polled, so a toggle reaches open tabs within ~20s. Any fetch
 * failure keeps the last known config — and before the first
 * successful fetch the defaults keep the site ON, so a Firebase
 * outage can never take VIBEIFY down by accident.
 *
 * Writes go through the Firebase SDK as the signed-in admin; RTDB
 * rules allow config writes only for the verified admin email.
 */
export interface SiteConfig {
  siteEnabled: boolean
  downloadForAll: boolean
  adsEnabled: boolean
  dailyOneAd: boolean
  /** Spotify-style ad break after every N finished songs (0 = off) */
  adBreakEverySongs: number
  /** Seconds before the ad-break Skip button unlocks */
  adSkipAfterSec: number
  adsensePublisherId: string
  adsenseSlotId: string
}

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  siteEnabled: true,
  downloadForAll: false,
  adsEnabled: false,
  dailyOneAd: false,
  adBreakEverySongs: 3,
  adSkipAfterSec: 5,
  adsensePublisherId: '',
  adsenseSlotId: '',
}

interface SiteConfigState extends SiteConfig {
  /** true once a config fetch has succeeded at least once */
  loaded: boolean
  init: () => void
  /** Admin-only; resolves false when the write was rejected. */
  update: (patch: Partial<SiteConfig>) => Promise<boolean>
}

const bool = (v: unknown, fallback: boolean) =>
  typeof v === 'boolean' ? v : fallback
const num = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(max, Math.max(min, Math.round(v)))
    : fallback
const str = (v: unknown) =>
  typeof v === 'string' ? v.trim().slice(0, 64) : ''

function sanitise(raw: unknown): SiteConfig {
  const c = (raw ?? {}) as Partial<Record<keyof SiteConfig, unknown>>
  return {
    siteEnabled: bool(c.siteEnabled, DEFAULT_SITE_CONFIG.siteEnabled),
    downloadForAll: bool(c.downloadForAll, DEFAULT_SITE_CONFIG.downloadForAll),
    adsEnabled: bool(c.adsEnabled, DEFAULT_SITE_CONFIG.adsEnabled),
    dailyOneAd: bool(c.dailyOneAd, DEFAULT_SITE_CONFIG.dailyOneAd),
    adBreakEverySongs: num(c.adBreakEverySongs, DEFAULT_SITE_CONFIG.adBreakEverySongs, 0, 20),
    adSkipAfterSec: num(c.adSkipAfterSec, DEFAULT_SITE_CONFIG.adSkipAfterSec, 0, 30),
    // AdSense ids look like ca-pub-1234567890123456 / 1234567890 —
    // anything else is treated as "not set" (house placeholder).
    adsensePublisherId: /^ca-pub-\d{10,20}$/.test(str(c.adsensePublisherId))
      ? str(c.adsensePublisherId)
      : '',
    adsenseSlotId: /^\d{6,20}$/.test(str(c.adsenseSlotId))
      ? str(c.adsenseSlotId)
      : '',
  }
}

let started = false

export const useSiteConfig = create<SiteConfigState>()((set, get) => ({
  ...DEFAULT_SITE_CONFIG,
  loaded: false,

  init: () => {
    if (started) return
    started = true
    const fetchConfig = async () => {
      try {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 5000)
        try {
          const res = await fetch(`${DATABASE_URL}/config.json`, {
            signal: ctrl.signal,
            cache: 'no-store',
          })
          if (!res.ok) return // rules not pasted yet / outage: stay as-is
          set({ ...sanitise(await res.json()), loaded: true })
        } finally {
          clearTimeout(timer)
        }
      } catch {
        /* offline / blocked: keep last known config (site stays on) */
      }
    }
    void fetchConfig()
    setInterval(() => {
      if (document.visibilityState === 'visible') void fetchConfig()
    }, 5_000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void fetchConfig()
    })
  },

  update: async (patch) => {
    // Defence in depth: the Admin page is already admin-gated and
    // RTDB rules enforce it server-side, but never even attempt a
    // write for a non-admin session.
    if (!isAdminUser(useAuth.getState().user)) return false
    const prev: SiteConfig = {
      siteEnabled: get().siteEnabled,
      downloadForAll: get().downloadForAll,
      adsEnabled: get().adsEnabled,
      dailyOneAd: get().dailyOneAd,
      adBreakEverySongs: get().adBreakEverySongs,
      adSkipAfterSec: get().adSkipAfterSec,
      adsensePublisherId: get().adsensePublisherId,
      adsenseSlotId: get().adsenseSlotId,
    }
    const next = sanitise({ ...prev, ...patch })
    set({ ...next, loaded: true }) // optimistic
    try {
      const [{ db }, { ref, update }] = await Promise.all([
        loadFirebase(),
        import('firebase/database'),
      ])
      await update(ref(db, 'config'), { ...patch })
      const verify = await fetch(`${DATABASE_URL}/config.json`, { cache: 'no-store' })
      if (verify.ok) set({ ...sanitise(await verify.json()), loaded: true })
      return true
    } catch {
      set(prev) // roll back — rules may not include config yet
      return false
    }
  },
}))
