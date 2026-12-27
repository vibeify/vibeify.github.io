import { AlertCircle, ChevronRight, Music2, RotateCcw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { countLabel } from '../../utils/format'

export function Section({
  eyebrow, title, subtitle, to, children, cvSize = 320,
}: {
  eyebrow?: string
  title: string
  subtitle?: string
  to?: string
  children: ReactNode
  /**
   * Estimated height (px) for content-visibility: off-screen sections
   * skip layout/paint (Home mounts ~18 sections / 150+ cards) while
   * staying in the DOM for find-in-page, focus and screen readers.
   * `auto` remembers the real height after first render, so the
   * estimate only sizes sections never scrolled to. Pass 0 to disable.
   */
  cvSize?: number
}) {
  return (
    <section
      className="mt-10 first:mt-0 md:mt-12"
      style={
        cvSize > 0
          ? { contentVisibility: 'auto', containIntrinsicSize: `auto ${cvSize}px` }
          : undefined
      }
    >
      <div className="mb-4 flex items-end justify-between gap-4 px-5 md:px-8">
        <div className="min-w-0">
          {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
          <h2 className="font-display text-[23px] font-semibold leading-tight text-cream sm:text-[26px] md:text-[30px]">
            {title}
          </h2>
          {subtitle && <p className="mt-1 hidden text-[13px] leading-relaxed text-fog md:block">{subtitle}</p>}
        </div>
        {to && (
          <Link
            to={to}
            aria-label={`See all: ${title}`}
            className="-my-2 flex min-h-[44px] flex-none items-center gap-1 pl-2 text-[13px] font-semibold text-fog transition hover:text-cream"
          >
            See all <ChevronRight size={15} />
          </Link>
        )}
      </div>
      {children}
    </section>
  )
}

export function RowScroller({ children }: { children: ReactNode }) {
  return (
    <div className="stagger no-scrollbar fade-edges flex gap-3.5 overflow-x-auto overscroll-x-contain scroll-px-5 px-5 pb-2 md:gap-4 after:w-1 after:flex-none after:content-[''] md:scroll-px-8 md:px-8">
      {children}
    </div>
  )
}

export function CardSkeletons({ count = 6 }: { count?: number }) {
  return (
    <RowScroller>
      <span role="status" className="sr-only">Loading songs…</span>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="w-[148px] flex-none sm:w-[160px] md:w-[190px]">
          <div className="skeleton aspect-square rounded-2xl" />
          {/* Match TrackCard title (24px) + artist (26px) so rows do
              not jump when real cards replace the skeletons. */}
          <div className="mt-3 flex h-[24px] items-center"><div className="skeleton h-4 w-3/4 rounded" /></div>
          <div className="flex h-[26px] items-center"><div className="skeleton h-3 w-1/2 rounded" /></div>
        </div>
      ))}
    </RowScroller>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="empty-state-in mx-5 flex flex-col items-center gap-3 rounded-2xl border border-line bg-panel px-5 py-8 text-center md:mx-8 md:px-6 md:py-10">
      <AlertCircle className="text-fog" size={28} />
      <p className="text-sm text-fog">{message || 'Something went wrong loading music.'}</p>
      <button
        onClick={onRetry}
        className="btn-cobalt flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold"
      >
        <RotateCcw size={15} /> Try again
      </button>
    </div>
  )
}

export function EmptyState({
  title, hint, icon: Icon = Music2, actionLabel, actionTo, onAction,
}: {
  title: string
  hint?: string
  icon?: LucideIcon
  actionLabel?: string
  actionTo?: string
  onAction?: () => void
}) {
  const actionCls =
    'btn-cobalt mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold'
  return (
    <div className="empty-state-in mx-5 flex flex-col items-center rounded-2xl border border-dashed border-line bg-panel/40 px-5 py-9 text-center md:mx-8 md:px-6 md:py-12">
      <span className="empty-state-icon grid h-14 w-14 place-items-center rounded-full border border-cobalt/40 bg-cobalt/[0.14] text-cobalt-bright">
        <Icon size={24} />
      </span>
      <p className="mt-4 font-display text-xl text-cream">{title}</p>
      {hint && <p className="mt-2 max-w-sm text-sm leading-relaxed text-fog">{hint}</p>}
      {actionLabel && actionTo && (
        <Link to={actionTo} className={actionCls}>{actionLabel}</Link>
      )}
      {actionLabel && onAction && (
        <button onClick={onAction} className={actionCls}>{actionLabel}</button>
      )}
    </div>
  )
}

export function Breadcrumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="px-5 pt-1 md:px-8">
      <ol className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-fog">
        {items.map((item, i) => (
          <li key={`${item.label}-${i}`} className="flex items-center gap-1.5">
            {i > 0 && <ChevronRight size={13} className="text-fog/60" aria-hidden="true" />}
            {item.to ? (
              <Link to={item.to} className="-my-2 inline-flex min-h-[44px] items-center rounded px-1 transition hover:text-cream">{item.label}</Link>
            ) : (
              <span aria-current="page" className="max-w-[46vw] truncate py-2 text-cream sm:max-w-[220px]">{item.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

export function TrackRowSkeletons({ count = 6 }: { count?: number }) {
  return (
    <div className="space-y-1 px-5 md:px-8" aria-label="Loading songs" role="status">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 sm:gap-3 sm:px-3">
          <div className="skeleton h-12 w-12 flex-none rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-4 w-2/5 rounded" />
            <div className="skeleton mt-2 h-3 w-1/4 rounded" />
          </div>
          <div className="skeleton hidden h-3 w-10 flex-none rounded sm:block" />
        </div>
      ))}
    </div>
  )
}

/**
 * Infinite-scroll sentinel + status. The sentinel div is observed by
 * useInfiniteReveal; the visible line is a quiet loading/end state
 * (also announced politely to screen readers).
 */
export function InfiniteSentinel({
  sentinelRef, loadingMore, exhausted, total,
}: {
  sentinelRef: React.RefObject<HTMLDivElement | null>
  loadingMore?: boolean
  exhausted?: boolean
  total?: number
}) {
  return (
    <div ref={sentinelRef} className="px-5 pb-2 pt-4 md:px-8" aria-live="polite">
      {loadingMore ? (
        <div className="space-y-2" role="status" aria-label="Loading more songs">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton h-[68px] rounded-xl" aria-hidden="true" />
          ))}
        </div>
      ) : exhausted && total ? (
        <p className="py-3 text-center text-[13px] text-fog">
          That is everything — {countLabel(total, 'song')}.
        </p>
      ) : (
        <span className="sr-only">Scroll for more songs</span>
      )}
    </div>
  )
}

export function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="page-enter pb-10">
      {children}
    </div>
  )
}


/**
 * Mount children only when the placeholder nears the viewport.
 * Home has ~18 sections / 200+ cards; mounting all of them on first
 * load (React tree + artwork <img> + store subscriptions for rows
 * thousands of px below the fold) was the main scroll/button lag on
 * phones, even with content-visibility skipping paint. Placeholder
 * keeps the section's approximate height so scroll position and the
 * scrollbar stay stable; once mounted it never unmounts.
 */
export function Deferred({
  children, minHeight = 340,
}: {
  children: ReactNode
  minHeight?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [show, setShow] = useState(
    () => typeof IntersectionObserver === 'undefined',
  )
  useEffect(() => {
    if (show || !ref.current) return
    let idleId = 0
    let timer = 0
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        // Mount on idle (120ms cap): fast scrolling used to mount
        // several sections in the same frame — React tree + dozens
        // of artwork decodes at once read as scroll lag. Spreading
        // the mounts keeps each frame cheap; the placeholder holds
        // the height meanwhile.
        const mount = () => setShow(true)
        if (window.requestIdleCallback) {
          idleId = window.requestIdleCallback(mount, { timeout: 120 })
        } else {
          timer = window.setTimeout(mount, 16)
        }
      },
      // Start mounting ~0.35 screens ahead so fast scrolling never
      // catches an empty placeholder, without mounting the whole page.
      { rootMargin: '220px 0px' },
    )
    io.observe(ref.current)
    return () => {
      io.disconnect()
      if (idleId) window.cancelIdleCallback?.(idleId)
      if (timer) window.clearTimeout(timer)
    }
  }, [show])
  if (show) return <>{children}</>
  return <div ref={ref} aria-hidden="true" style={{ minHeight }} />
}
