import { Megaphone } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useSiteConfig } from '../../store/siteConfig'

declare global {
  interface Window {
    adsbygoogle?: unknown[]
  }
}

/**
 * Advertisement slot — shown only when the admin ads toggle is ON.
 *
 * Until the admin saves a Google AdSense publisher + slot id in the
 * Admin dashboard, this renders a labelled VIBEIFY house placeholder
 * (no fake ad network, no tracking). Once both ids are set it loads
 * the real AdSense script and renders a responsive ad unit instead.
 * CSP in index.html already allows the AdSense domains.
 *
 * Always in normal document flow (never fixed/overlay), so it can
 * never overlap the player, nav or lyrics.
 */
export function AdSlot({
  placement,
  className = '',
}: {
  placement: 'home' | 'player'
  className?: string
}) {
  const adsEnabled = useSiteConfig((s) => s.adsEnabled)
  const publisherId = useSiteConfig((s) => s.adsensePublisherId)
  const slotId = useSiteConfig((s) => s.adsenseSlotId)
  const insRef = useRef<HTMLModElement>(null)
  const pushed = useRef(false)
  const useAdSense = !!publisherId && !!slotId

  useEffect(() => {
    if (!adsEnabled || !useAdSense) return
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
  }, [adsEnabled, useAdSense, publisherId])

  if (!adsEnabled) return null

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
      {useAdSense ? (
        <ins
          ref={insRef}
          className="adsbygoogle block min-h-[90px] w-full"
          data-ad-client={publisherId}
          data-ad-slot={slotId}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      ) : (
        <div className="flex items-center gap-3.5 bg-[linear-gradient(120deg,rgba(52,84,161,0.35),transparent_70%)] px-4 pb-4 pt-1.5">
          <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-cobalt text-cream">
            <Megaphone size={19} />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-display text-[16px] font-semibold text-cream">
              VIBEIFY — Feel the Music
            </span>
            <span className="block truncate text-[12px] text-fog">
              Your ad could be here · vibeify.github.io
            </span>
          </span>
        </div>
      )}
    </div>
  )
}
