// Toast stack, split out of Modals.tsx: it is always mounted, so it
// must not drag framer-motion (via the modal shell) into the entry
// chunk. Enter animation is CSS (.toast-in); dismissal is instant.
import { X } from 'lucide-react'
import { usePlayer } from '../../store/player'
import { useUi } from '../../store/ui'

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  const hasPlayer = usePlayer((s) => !!s.current)
  const dismiss = useUi((s) => s.dismiss)
  const installBannerVisible = useUi((s) => s.installBannerVisible)
  // The install banner (Layout, z-60) lives in the same bottom zone:
  // when it is up, toasts stack above it (banner is ~4.25rem tall)
  // instead of covering / being covered by it.
  const bottom = installBannerVisible
    ? hasPlayer
      ? 'bottom-[calc(14.5rem+env(safe-area-inset-bottom))] md:bottom-[12.75rem]'
      : 'bottom-[calc(10rem+env(safe-area-inset-bottom))] md:bottom-28'
    : hasPlayer
      ? 'bottom-[calc(9.5rem+env(safe-area-inset-bottom))] md:bottom-28'
      : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-28'
  return (
    <div className={`toast-stack pointer-events-none fixed left-1/2 z-[100] flex w-full max-w-sm -translate-x-1/2 flex-col items-center gap-2 px-4 ${bottom}`} aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="toast-item toast-in pointer-events-auto flex max-w-full items-center gap-2 rounded-3xl border border-line bg-panel2 py-1.5 pl-5 pr-1.5 text-[13px] font-semibold text-cream shadow-2xl shadow-black/70 sm:rounded-full"
            role="status"
          >
            <span className="line-clamp-2 min-w-0 tabular-nums">{t.message}</span>
            {t.actionLabel && t.onAction && (
              <button
                className="flex min-h-[44px] flex-none items-center rounded-full bg-cobalt px-4 text-[12px] font-bold text-cream transition hover:bg-cobalt-bright"
                onClick={() => { t.onAction?.(); dismiss(t.id) }}
              >
                {t.actionLabel}
              </button>
            )}
            <button className="icon-btn h-11 w-11 flex-none" onClick={() => dismiss(t.id)} aria-label="Dismiss notification">
              <X size={14} />
            </button>
          </div>
        ))}
    </div>
  )
}

