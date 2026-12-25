import { motion } from 'framer-motion'
import { AlertCircle, ChevronRight, Music2, RotateCcw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'; import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export function Section({
  eyebrow, title, subtitle, to, children,
}: {
  eyebrow?: string
  title: string
  subtitle?: string
  to?: string
  children: ReactNode
}) {
  return (
    <section className="mt-10 first:mt-0 md:mt-12">
      <div className="mb-4 flex items-end justify-between gap-4 px-5 md:px-8">
        <div className="min-w-0">
          {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
          <h2 className="font-display text-[23px] font-semibold leading-tight text-cream sm:text-[26px] md:text-[30px]">
            {title}
          </h2>
          {subtitle && <p className="mt-1 text-[13px] leading-relaxed text-fog">{subtitle}</p>}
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
    <div className="stagger no-scrollbar fade-edges flex snap-x snap-proximity gap-3.5 overflow-x-auto overscroll-x-contain scroll-smooth scroll-px-5 px-5 pb-2 md:gap-4 after:w-1 after:flex-none after:content-[''] md:scroll-px-8 md:px-8">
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
          <div className="skeleton mt-3 h-4 w-3/4 rounded" />
          <div className="skeleton mt-2 h-3 w-1/2 rounded" />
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
        <div key={i} className="flex items-center gap-3.5 rounded-xl px-3 py-2.5">
          <div className="skeleton h-12 w-12 flex-none rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-4 w-2/5 rounded" />
            <div className="skeleton mt-2 h-3 w-1/4 rounded" />
          </div>
          <div className="skeleton h-3 w-10 flex-none rounded" />
        </div>
      ))}
    </div>
  )
}

export function PageShell({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="pb-10"
    >
      {children}
    </motion.div>
  )
}

export function EqBars() {
  return (
    <span className="eq" aria-hidden="true">
      <span /><span /><span />
    </span>
  )
}

export function InfiniteSentinel({ sentinelRef, hasMore, onVisible, active = true, loading = false, loadingMore = false, exhausted = false, total, visibleCount, label = 'Loading more…' }: { sentinelRef?: React.RefObject<HTMLDivElement | null>; hasMore?: boolean; onVisible?: () => void; active?: boolean; loading?: boolean; loadingMore?: boolean; exhausted?: boolean; total?: number; visibleCount?: number; label?: string }) {
  const innerRef = useRef<HTMLDivElement | null>(null)
  const ref = sentinelRef ?? innerRef
  useEffect(() => {
    if (!active || !onVisible || !ref.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) onVisible() }, { rootMargin: '600px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [active, onVisible, ref])
  const show = active && !exhausted && (hasMore ?? true)
  if (!show) return null
  const countLabel = typeof total === 'number' && typeof visibleCount === 'number' ? ` (${visibleCount}/${total})` : ''
  return <div ref={ref} className="flex justify-center py-8 text-[13px] text-fog" aria-live="polite">{loading || loadingMore ? label : `Scroll for more${countLabel}`}</div>
}
