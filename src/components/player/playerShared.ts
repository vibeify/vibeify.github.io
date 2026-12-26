import { useEffect, useRef } from 'react'

/** Tiny haptic tick where supported (Android Chrome); silent elsewhere. */
export function haptic(ms = 8) {
  try { navigator.vibrate?.(ms) } catch { /* unsupported */ }
}

/**
 * Outside-click + Escape dismissal for the sleep/speed popovers.
 * Attach the returned ref to the wrapper holding trigger + popover.
 * Escape also returns focus to the trigger button.
 */
export function usePopoverDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  }, [close])
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      // If this runs before the full player's dialog handler, the
      // popover closes alone; if after, the dialog handler has
      // already closed the popover instead of the player.
      e.stopImmediatePropagation()
      closeRef.current()
      ref.current
        ?.querySelector<HTMLElement>('button[aria-expanded]')
        ?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  return ref
}

