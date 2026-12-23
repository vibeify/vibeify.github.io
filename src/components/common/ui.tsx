import { motion } from 'framer-motion'
import { AlertCircle, ChevronRight, RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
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
          <h2 className="font-display text-[24px] font-semibold leading-tight text-cream sm:text-[26px] md:text-[30px]">
            {title}
          </h2>
          {subtitle && <p className="mt-1 truncate text-[13px] text-fog">{subtitle}</p>}
        </div>
        {to && (
          <Link
            to={to}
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
    <div className="stagger no-scrollbar fade-edges flex snap-x gap-4 overflow-x-auto scroll-smooth scroll-px-5 px-5 pb-2 after:w-1 after:flex-none after:content-[''] md:scroll-px-8 md:px-8">
      {children}
    </div>
  )
}

export function CardSkeletons({ count = 6 }: { count?: number }) {
  return (
    <RowScroller>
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
    <div className="mx-5 flex flex-col items-center gap-3 rounded-2xl border border-line bg-panel px-6 py-10 text-center md:mx-8">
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

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mx-5 rounded-2xl border border-dashed border-line px-6 py-12 text-center md:mx-8">
      <p className="font-display text-xl text-cream">{title}</p>
      {hint && <p className="mt-2 text-sm text-fog">{hint}</p>}
    </div>
  )
}

export function PageShell({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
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
