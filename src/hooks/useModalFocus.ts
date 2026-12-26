import { useEffect, useRef } from 'react'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Open-dialog stack: only the topmost dialog answers Esc/Tab, so a
 * dialog opened over another (queue over full player, a modal over
 * either) closes alone instead of every layer closing at once.
 */
const modalStack: object[] = []

/**
 * Light modal focus management: Esc closes, Tab stays inside the dialog,
 * focus moves in on open and returns to the opener on close.
 * Attach the returned ref to the dialog panel element.
 * `initialFocus: 'panel'` focuses the panel itself instead of the
 * first field (players, where the first input is the seek slider).
 */
export function useModalFocus<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
  options?: { initialFocus?: 'field' | 'panel' },
) {
  const initialFocus = options?.initialFocus
  const ref = useRef<T>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return
    const token = {}
    modalStack.push(token)
    const panel = ref.current
    const opener = document.activeElement as HTMLElement | null
    // Lock background scroll while the dialog is open (mobile especially:
    // the page behind used to scroll under the sheet). Restored on close;
    // nested dialogs keep the original value via the dataset marker.
    const body = document.body
    const locks = Number(body.dataset.modalLock || 0)
    if (locks === 0) {
      body.dataset.modalPrevOverflow = body.style.overflow
      body.style.overflow = 'hidden'
    }
    body.dataset.modalLock = String(locks + 1)
    // Focus the first field if there is one, else the panel itself.
    const first =
      initialFocus === 'panel'
        ? null
        : panel?.querySelector<HTMLElement>('input, textarea, select')
    ;(first ?? panel)?.focus({ preventScroll: true })

    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return
      if (e.key === 'Escape') {
        e.preventDefault()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab' || !panel) return
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      )
      if (!items.length) return
      // Focus escaped the dialog (e.g. click on overlay): pull it back in.
      if (!panel.contains(document.activeElement)) {
        e.preventDefault()
        ;(e.shiftKey ? items[items.length - 1] : items[0]).focus()
        return
      }
      const firstEl = items[0]
      const lastEl = items[items.length - 1]
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault()
        lastEl.focus()
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault()
        firstEl.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      const i = modalStack.indexOf(token)
      if (i >= 0) modalStack.splice(i, 1)
      document.removeEventListener('keydown', onKey, true)
      const remaining = Number(body.dataset.modalLock || 1) - 1
      if (remaining <= 0) {
        delete body.dataset.modalLock
        body.style.overflow = body.dataset.modalPrevOverflow || ''
        delete body.dataset.modalPrevOverflow
      } else {
        body.dataset.modalLock = String(remaining)
      }
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open, initialFocus])

  return ref
}
