import { SkipForward } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { isAdminUser } from '../../services/admin'
import { useAuth } from '../../store/auth'
import { useSiteConfig } from '../../store/siteConfig'
import { usePlayer } from '../../store/player'
import { registerAdBreakHandler } from '../../services/adGate'

declare global {
  interface Window {
    adsbygoogle?: unknown[]
  }
}

/**
 * Advertisement slots + Daily One Ad mode (admin toggles, RTDB config).
 *
 * - adsEnabled OFF            → no ads anywhere (master switch).
 * - adsEnabled ON, dailyOneAd OFF → inline slots on home + player.
 * - adsEnabled ON, dailyOneAd ON  → ONE dismissible ad modal on the
 *   first open of the day (per device, localStorage date), then the
 *   whole day is ad-free: inline slots stay hidden and the modal
 *   never reappears until the next calendar day.
 *
 * The verified admin never sees any ad (slots or daily modal), and
 * ads stay hidden until auth resolves so they cannot flash for admin.
 *
 * Real ads run via Monetag, loaded dynamically by MonetagLoader
 * below (admin per-format toggles in RTDB config).
 * The house placeholder is disabled: inline slots, the daily modal
 * and ad breaks render only when the admin saves a Google AdSense
 * publisher + slot id, otherwise they stay hidden entirely.
 */


/**
 * Dynamic Monetag loader — replaces the static index.html tag so the
 * admin per-format toggles actually control it:
 * - Master Advertisement OFF, config not loaded yet, auth still
 *   resolving, or the verified admin → no script at all (admin ad-free).
 * - All Monetag formats OFF → no script.
 * - Only In-Page Push ON → the single In-Page Push zone script.
 * - Popunder / Vignette / Push Notifications ON → Monetag Multitag
 *   (one script serves those formats; Monetag controls their mix).
 * Loads once per page; toggling formats off stops it on next visit.
 */
let monetagLoaded = false
export function MonetagLoader() {
  const loaded = useSiteConfig((s) => s.loaded)
  const adsEnabled = useSiteConfig((s) => s.adsEnabled)
  const adsPopunder = useSiteConfig((s) => s.adsPopunder)
  const adsInPagePush = useSiteConfig((s) => s.adsInPagePush)
  const adsVignette = useSiteConfig((s) => s.adsVignette)
  const adsPushNotifications = useSiteConfig((s) => s.adsPushNotifications)
  const user = useAuth((s) => s.user)
  const authLoading = useAuth((s) => s.loading)

  useEffect(() => {
    if (monetagLoaded || !loaded || !adsEnabled || authLoading) return
    if (isAdminUser(user)) return
    const anyMonetag = adsPopunder || adsInPagePush || adsVignette || adsPushNotifications
    if (!anyMonetag) return
    monetagLoaded = true
    const script = document.createElement('script')
    script.async = true
    script.dataset.cfasync = 'false'
    if (!adsPopunder && !adsVignette && !adsPushNotifications && adsInPagePush) {
      // In-Page Push only: single-format zone.
      script.dataset.zone = '12559557'
      script.src = 'https://example.invalid/tag.min.js'
    } else {
      // Multitag: Popunder + In-Page Push + Vignette + Push Notifications.
      script.dataset.zone = '327134'
      script.src = 'about:blank#monetag-removed'
    }
    document.head.appendChild(script)
  }, [loaded, adsEnabled, adsPopunder, adsInPagePush, adsVignette, adsPushNotifications, user, authLoading])

  return null
}

const DAILY_AD_KEY = 'vibeify:daily-ad-date'
let memorySeenDate = ''

const todayKey = () => {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function dailyAdSeenToday(): boolean {
  const today = todayKey()
  if (memorySeenDate === today) return true
  try {
    return localStorage.getItem(DAILY_AD_KEY) === today
  } catch {
    return false
  }
}

function markDailyAdSeen() {
  memorySeenDate = todayKey()
  try {
    localStorage.setItem(DAILY_AD_KEY, memorySeenDate)
  } catch {
    /* private mode / storage blocked — in-memory flag still applies */
  }
}

/** The ad itself: real AdSense unit when ids are set, else nothing (Monetag runs from index.html). */
function AdCreative({ large = false }: { large?: boolean }) {
  const publisherId = useSiteConfig((s) => s.adsensePublisherId)
  const slotId = useSiteConfig((s) => s.adsenseSlotId)
  const insRef = useRef<HTMLModElement>(null)
  const pushed = useRef(false)
  const useAdSense = !!publisherId && !!slotId

  useEffect(() => {
    if (!useAdSense) return
    const src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${publisherId}`
    if (!document.querySelector(`script[src="${src}"]`)) {
      const script = document.createElement('script')
      script.async = true
      script.src = src
      script.crossOrigin = 'anonymous'
      document.head.appendChild(script)
    }
    if (!pushed.current && insRef.current) {
      pushed.current = true
      try {
        ;(window.adsbygoogle = window.adsbygoogle || []).push({})
      } catch {
        /* AdSense blocked/offline — slot stays empty, app unaffected */
      }
    }
  }, [useAdSense, publisherId])

  if (useAdSense) {
    return (
      <ins
        ref={insRef}
        className={`adsbygoogle block w-full ${large ? 'min-h-[250px]' : 'min-h-[90px]'}`}
        data-ad-client={publisherId}
        data-ad-slot={slotId}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    )
  }
  return null
}

/**
 * Inline advertisement slot (home / player). Always in normal
 * document flow (never fixed/overlay), so it can never overlap the
 * player, nav or lyrics. Hidden entirely in Daily One Ad mode —
 * that mode's single modal ad replaces the slots.
 */
export function AdSlot({
  placement,
  className = '',
}: {
  placement: 'home' | 'player'
  className?: string
}) {
  const adsEnabled = useSiteConfig((s) => s.adsEnabled)
  const dailyOneAd = useSiteConfig((s) => s.dailyOneAd)
  const isAdmin = useAuth((s) => isAdminUser(s.user))
  const authLoading = useAuth((s) => s.loading)
  const publisherId = useSiteConfig((s) => s.adsensePublisherId)
  const slotId = useSiteConfig((s) => s.adsenseSlotId)

  if (isAdmin || authLoading || !adsEnabled || dailyOneAd || !publisherId || !slotId) return null

  return (
    <div
      role="complementary"
      aria-label="Advertisement"
      data-ad-placement={placement}
      className={`overflow-hidden rounded-3xl border border-line bg-panel ${className}`}
    >
      <p className="px-4 pt-2.5 text-[10px] font-bold uppercase tracking-[0.24em] text-fog/70">
        Advertisement
      </p>
      <AdCreative />
    </div>
  )
}

/**
 * Daily One Ad: shows once on the first open of the day when both
 * adsEnabled and dailyOneAd are ON, then stays away all day.
 * The date is marked the moment the ad is shown, so refreshes,
 * re-logins and new tabs the same day never show it again.
 * A tab left open overnight gets the next day's single ad too.
 */
export function DailyAdModal() {
  const adsEnabled = useSiteConfig((s) => s.adsEnabled)
  const dailyOneAd = useSiteConfig((s) => s.dailyOneAd)
  const loaded = useSiteConfig((s) => s.loaded)
  const isAdmin = useAuth((s) => isAdminUser(s.user))
  const authLoading = useAuth((s) => s.loading)
  const publisherId = useSiteConfig((s) => s.adsensePublisherId)
  const slotId = useSiteConfig((s) => s.adsenseSlotId)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (isAdmin || authLoading || !loaded || !adsEnabled || !dailyOneAd || !publisherId || !slotId) {
      setOpen(false)
      return
    }
    const check = () => {
      if (!dailyAdSeenToday()) {
        markDailyAdSeen()
        setOpen(true)
      }
    }
    check()
    // Next-day rollover for tabs left open + cross-tab dismissal sync.
    const timer = setInterval(check, 60_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === DAILY_AD_KEY && e.newValue === todayKey()) {
        memorySeenDate = e.newValue
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('storage', onStorage)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('storage', onStorage)
    }
  }, [isAdmin, authLoading, loaded, adsEnabled, dailyOneAd, publisherId, slotId])


  if (!open || isAdmin || authLoading) return null

  return (
    <AdBreakCard
      note="That was today’s one ad — enjoy the rest of the day ad-free 🎵"
      onDone={() => setOpen(false)}
    />
  )
}

const AD_BREAK_SEC = 15

/**
 * Spotify-style full-screen ad break card: blurred artwork backdrop,
 * "Ad" label, sponsored message, countdown + progress bar, Skip
 * unlocks after the admin-set seconds, auto-ends at AD_BREAK_SEC.
 */
function AdBreakCard({ note, onDone }: { note?: string; onDone: () => void }) {
  const skipAfter = useSiteConfig((s) => s.adSkipAfterSec)
  const artwork = usePlayer((s) => s.current?.artwork)
  const [elapsed, setElapsed] = useState(0)
  const doneRef = useRef(false)
  const finish = () => {
    if (doneRef.current) return
    doneRef.current = true
    onDone()
  }
  useEffect(() => {
    const t0 = Date.now()
    const iv = setInterval(() => {
      const e = (Date.now() - t0) / 1000
      setElapsed(e)
      if (e >= AD_BREAK_SEC) finish()
    }, 100)
    return () => clearInterval(iv)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const canSkip = elapsed >= skipAfter
  const remaining = Math.max(0, Math.ceil(AD_BREAK_SEC - elapsed))
  return (
    <div className="fixed inset-0 z-[96] flex items-center justify-center overflow-hidden bg-ink p-4" role="dialog" aria-modal="true" aria-label="Advertisement">
      {artwork && (
        <img src={artwork} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-40 blur-3xl" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/80" />
      <div className="relative w-full max-w-md overflow-hidden rounded-[28px] border border-white/10 bg-panel/95 shadow-2xl shadow-black/70">
        <div className="flex items-center justify-between px-5 pt-4">
          <span className="rounded-full bg-cream px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-ink">Ad</span>
          <span className="text-[12px] font-semibold tabular-nums text-fog" aria-live="polite">
            {canSkip ? 'You can skip' : `Skip in ${Math.ceil(skipAfter - elapsed)}s`} · {remaining}s
          </span>
        </div>
        <p className="px-5 pt-2 text-[11px] font-bold uppercase tracking-[0.24em] text-fog/70">Sponsored</p>
        <AdCreative large />
        <div className="px-5 pb-5">
          <div className="h-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={AD_BREAK_SEC} aria-valuenow={Math.min(AD_BREAK_SEC, Math.floor(elapsed))}>
            <div className="h-full rounded-full bg-cobalt transition-[width] duration-100 ease-linear" style={{ width: `${Math.min(100, (elapsed / AD_BREAK_SEC) * 100)}%` }} />
          </div>
          <button onClick={finish} disabled={!canSkip} className="btn-cobalt mt-4 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full text-[14px] font-bold disabled:opacity-40">
            <SkipForward size={17} /> {canSkip ? 'Skip ad · Back to music' : `Skip in ${Math.ceil(skipAfter - elapsed)}s`}
          </button>
          {note && <p className="mt-2.5 text-center text-[12px] text-fog">{note}</p>}
        </div>
      </div>
    </div>
  )
}

/**
 * Registers the ad-break handler the player calls between songs
 * (every N finished songs, admin-configured). Admin never sees it;
 * Daily One Ad mode disables breaks (its own daily card instead).
 */
export function AdBreakOverlay() {
  const publisherId = useSiteConfig((s) => s.adsensePublisherId)
  const slotId = useSiteConfig((s) => s.adsenseSlotId)
  const [open, setOpen] = useState(false)
  const resolveRef = useRef<((v: boolean) => void) | null>(null)
  useEffect(() => {
    registerAdBreakHandler(
      () =>
        new Promise<boolean>((resolve) => {
          if (!publisherId || !slotId) return resolve(false)
          resolveRef.current = resolve
          setOpen(true)
        }),
    )
    return () => registerAdBreakHandler(null)
  }, [publisherId, slotId])
  if (!open) return null
  return (
    <AdBreakCard
      onDone={() => {
        setOpen(false)
        resolveRef.current?.(true)
        resolveRef.current = null
      }}
    />
  )
}
