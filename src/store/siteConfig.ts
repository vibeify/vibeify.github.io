import { create } from 'zustand'
import { DATABASE_URL, loadFirebase } from '../services/firebase'
import { isAdminUser } from '../services/admin'
import { useAuth } from './auth'
import { validateSiteConfigPatch } from '../utils/validate'

/**
 * Remote site config (Firebase RTDB `config` node) — admin killer
 * switch + feature toggles, controlled from the Admin dashboard.
 *
 *   config/siteEnabled     false = maintenance screen for everyone
 *                          except the verified admin
 *   config/downloadForAll  true = download button for every listener
 *                          (default false = admin only, as before)
 *   config/adsEnabled      true = advertisement slots are shown
 *   config/adsAdBreak      ad-break toggle (default true)
 *   config/dailyOneAd      true (with adsEnabled) = one ad on first
 *                          open of the day, then ad-free all day
 *   config/adsensePublisherId / adsenseSlotId
 *                          Google AdSense ids; while empty the ad
 *                          slots show a VIBEIFY house placeholder
 *
 * Read via RTDB REST (public-read in rules, no auth needed) and
 * polled every 45s while visible, so a toggle reaches open tabs
 * within ~45s (immediately on tab refocus / reconnect). Any fetch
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
  /** Spotify-style ad break on/off (frequency below still applies) */
  adsAdBreak: boolean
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
  adsAdBreak: true,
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
    adsAdBreak: bool(c.adsAdBreak, DEFAULT_SITE_CONFIG.adsAdBreak),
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
// Race guard: a poll that started before/during an admin write must
// never overwrite the optimistic value with the stale server value
// (that made the killer switch flip OFF, then back ON by itself).
let writeInFlight = 0
let lastWriteDoneAt = 0
let fetchSeq = 0

export const useSiteConfig = create<SiteConfigState>()((set, get) => ({
  ...DEFAULT_SITE_CONFIG,
  loaded: false,

  init: () => {
    if (started) return
    started = true
    let fetchInFlight = false
    const fetchConfig = async () => {
      if (writeInFlight > 0 || fetchInFlight) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      fetchInFlight = true
      const seq = ++fetchSeq
      const startedAt = Date.now()
      try {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 5000)
        try {
          const res = await fetch(`${DATABASE_URL}/config.json`, {
            signal: ctrl.signal,
            cache: 'no-store',
          })
          if (!res.ok) return // rules not pasted yet / outage: stay as-is
          const data = await res.json()
          // Drop stale responses: a newer fetch started, a write is in
          // flight, or a write finished after this fetch began.
          if (seq !== fetchSeq || writeInFlight > 0 || lastWriteDoneAt > startedAt) return
          const next = sanitise(data)
          const cur = get()
          // Unchanged config (the common case): skip set() entirely so
          // no subscriber churns on every poll.
          if (
            cur.loaded &&
            (Object.keys(next) as (keyof SiteConfig)[]).every((k) => cur[k] === next[k])
          )
            return
          set({ ...next, loaded: true })
        } finally {
          clearTimeout(timer)
        }
      } catch {
        /* offline / blocked: keep last known config (site stays on) */
      } finally {
        fetchInFlight = false
      }
    }
    void fetchConfig()
    setInterval(() => {
      if (document.visibilityState === 'visible') void fetchConfig()
    }, 45_000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void fetchConfig()
    })
    window.addEventListener('online', () => void fetchConfig())
  },

  update: async (patch) => {
    // Defence in depth: the Admin page is already admin-gated and
    // RTDB rules enforce it server-side, but never even attempt a
    // write for a non-admin session.
    if (!isAdminUser(useAuth.getState().user)) return false
    // Only validated, known fields ever reach RTDB (rules enforce
    // the same shapes; an invalid patch must not write at all).
    const cleanPatch = validateSiteConfigPatch(patch)
    if (!cleanPatch) return false
    const prev: SiteConfig = {
      siteEnabled: get().siteEnabled,
      downloadForAll: get().downloadForAll,
      adsEnabled: get().adsEnabled,
      adsAdBreak: get().adsAdBreak,
      dailyOneAd: get().dailyOneAd,
      adBreakEverySongs: get().adBreakEverySongs,
      adSkipAfterSec: get().adSkipAfterSec,
      adsensePublisherId: get().adsensePublisherId,
      adsenseSlotId: get().adsenseSlotId,
    }
    const next = sanitise({ ...prev, ...cleanPatch })
    set({ ...next, loaded: true }) // optimistic
    writeInFlight++
    try {
      // REST PATCH with a freshly refreshed ID token: deterministic
      // (SDK update can queue offline and resolve late), and HTTP
      // status tells us immediately if rules/auth rejected the write.
      const { auth } = await loadFirebase()
      const user = auth.currentUser
      if (!user) throw new Error('not signed in')
      const token = await user.getIdToken(true)
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 10000)
      let res: Response
      try {
        res = await fetch(
          `${DATABASE_URL}/config.json?auth=${encodeURIComponent(token)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cleanPatch),
            signal: ctrl.signal,
          },
        )
      } finally {
        clearTimeout(timer)
      }
      if (!res.ok) throw new Error(`config write rejected: ${res.status}`)
      // Verified read-back: only trust the server value when every
      // patched field matches. A null/stale read must NOT reset the
      // switch to defaults (siteEnabled=true) or claim success.
      for (let attempt = 0; attempt < 3; attempt++) {
        const verify = await fetch(`${DATABASE_URL}/config.json?ts=${Date.now()}`, {
          cache: 'no-store',
        })
        if (verify.ok) {
          const server = sanitise(await verify.json())
          const matches = (Object.keys(cleanPatch) as (keyof SiteConfig)[]).every(
            (k) => server[k] === next[k],
          )
          if (matches) {
            set({ ...server, loaded: true })
            return true
          }
        }
        await new Promise((r) => setTimeout(r, 600))
      }
      throw new Error('config write did not persist')
    } catch {
      set(prev) // roll back — write truly failed, show real state
      return false
    } finally {
      writeInFlight--
      lastWriteDoneAt = Date.now()
      fetchSeq++ // invalidate any poll response still in flight
    }
  },
}))
