import { Download, Share, X } from 'lucide-react'
import { useEffect } from 'react'
import { usePwa } from '../../services/pwa'

function isIos() {
  return (
    typeof navigator !== 'undefined' &&
    /iphone|ipad|ipod/i.test(navigator.userAgent) &&
    !/crios|fxios|edgios/i.test(navigator.userAgent)
  )
}

/**
 * Fallback shown when the browser has no native install prompt
 * (iOS Safari, already-dismissed prompt, unsupported browser):
 * clean Add-to-Home-Screen instructions instead of an APK link.
 */
export function InstallHelpModal() {
  const open = usePwa((s) => s.installHelpOpen)
  const setOpen = usePwa((s) => s.setInstallHelpOpen)
  const installEvent = usePwa((s) => s.installEvent)
  const promptInstall = usePwa((s) => s.promptInstall)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (!open) return null
  const ios = isIos()
  const steps = ios
    ? [
        'Tap the Share button in Safari.',
        'Scroll down and tap "Add to Home Screen".',
        'Tap "Add" — VIBEIFY appears on your home screen like an app.',
      ]
    : [
        'Open your browser menu (⋮ or …).',
        'Tap "Install app" or "Add to Home screen".',
        'Confirm — VIBEIFY appears on your home screen like an app.',
      ]

  return (
    <div
      className="modal-backdrop fixed inset-0 z-[90] grid place-items-end bg-black/70 backdrop-blur-sm sm:place-items-center sm:p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Install VIBEIFY"
        className="w-full max-w-md rounded-t-3xl border border-line bg-panel p-6 shadow-2xl shadow-black/70 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt text-cream">
              <Download size={19} />
            </span>
            <div>
              <h2 className="font-display text-[20px] font-semibold leading-tight text-cream">
                Install VIBEIFY
              </h2>
              <p className="text-[12.5px] text-fog">Add it to your home screen — opens like an app.</p>
            </div>
          </div>
          <button
            className="icon-btn h-11 w-11 flex-none"
            onClick={() => setOpen(false)}
            aria-label="Close install instructions"
            title="Close"
          >
            <X size={16} />
          </button>
        </div>

        <ol className="mt-5 space-y-2.5">
          {steps.map((step, i) => (
            <li
              key={step}
              className="flex items-center gap-3 rounded-xl border border-line bg-ink/60 px-4 py-3 text-[14px] font-medium text-cream"
            >
              <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-cobalt text-[12px] font-bold text-cream">
                {i + 1}
              </span>
              <span className="flex items-center gap-2">
                {ios && i === 0 ? <Share size={15} className="flex-none text-cobalt-bright" /> : null}
                {step}
              </span>
            </li>
          ))}
        </ol>

        {installEvent && (
          <button
            className="btn-primary mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full text-sm font-bold"
            onClick={() => {
              setOpen(false)
              void promptInstall()
            }}
          >
            <Download size={16} /> Install now
          </button>
        )}
      </div>
    </div>
  )
}
