import { Megaphone, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { isAdminUser } from '../../services/admin'
import { useAuth } from '../../store/auth'
import { useSiteConfig } from '../../store/siteConfig'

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
 * Until the admin saves a Google AdSense publisher + slot id in the
 * Admin dashboard, ads render a labelled VIBEIFY house placeholder
 * (no fake ad network, no tracking). Once both ids are set the real
 * AdSense unit loads instead. CSP in index.html allows AdSense.
 */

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

/** The ad itself: real AdSense unit when ids are set, else house ad. */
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
  return (
    <div
      className={`flex items-center gap-3.5 bg-[linear-gradient(120deg,rgba(52,84,161,0.35),transparent_70%)] px-4 ${
        large ? 'py-8' : 'pb-4 pt-1.5'
      }`}
    >
      <span
        className={`grid flex-none place-items-center rounded-2xl bg-cobalt text-cream ${
          large ? 'h-14 w-14' : 'h-11 w-11'
        }`}
      >
        <Megaphone size={large ? 24 : 19} />
      </span>
      <span className="min-w-0">
        <span
          className={`block truncate font-display font-semibold text-cream ${
            large ? 'text-[20px]' : 'text-[16px]'
          }`}
        >
          VIBEIFY — Feel the Music
        </span>
        <span className="block truncate text-[12px] text-fog">
          Your ad could be here · vibeify.github.io
        </span>
      </span>
    </div>
  )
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

  if (isAdmin || authLoading || !adsEnabled || dailyOneAd) return null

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
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (isAdmin || authLoading || !loaded || !adsEnabled || !dailyOneAd) {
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
  }, [isAdmin, authLoading, loaded, adsEnabled, dailyOneAd])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open || isAdmin || authLoading) return null

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Advertisement"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-3xl border border-line bg-panel shadow-2xl shadow-black/70"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 pt-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-fog/70">
            Advertisement
          </p>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close advertisement"
            title="Close"
            className="grid h-11 w-11 flex-none place-items-center rounded-full text-fog transition hover:bg-white/[0.06] hover:text-cream"
          >
            <X size={18} />
          </button>
        </div>
        <AdCreative large />
        <div className="px-4 pb-4 pt-1">
          <button
            onClick={() => setOpen(false)}
            className="btn-cobalt flex min-h-[48px] w-full items-center justify-center rounded-full text-[14px] font-bold"
          >
            Continue listening
          </button>
          <p className="mt-2.5 text-center text-[12px] text-fog">
            Aaj ka ek ad ho gaya — baaki poora din ad-free 🎵
          </p>
        </div>
      </div>
    </div>
  )
}
