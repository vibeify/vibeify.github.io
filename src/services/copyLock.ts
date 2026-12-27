// Copy lock: website text/UI cannot be copied. Text selection,
// right-click menu, copy/cut and image drag are blocked — but typing,
// paste and select stay fully normal in inputs/search/login.
// Programmatic clipboard from share buttons is unaffected (it never
// fires a copy event).

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('[data-allow-copy]')) return true
  const el = target.closest('input, textarea, select, [contenteditable]')
  if (!el) return false
  if (el instanceof HTMLInputElement) {
    // Range/checkbox/file inputs have no text selection anyway.
    return !['range', 'checkbox', 'radio', 'file', 'button', 'submit'].includes(el.type)
  }
  if (el instanceof HTMLElement && el.isContentEditable) return true
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
}

export function installCopyLock() {
  const block = (e: Event) => {
    if (!isEditable(e.target)) e.preventDefault()
  }
  // Right-click / long-press menu, copy, cut, selection start, drag.
  document.addEventListener('contextmenu', block)
  document.addEventListener('copy', block)
  document.addEventListener('cut', block)
  document.addEventListener('selectstart', block)
  document.addEventListener('dragstart', block)
  // Keyboard: Ctrl/Cmd + C/X/A/U/S outside editable fields.
  // Paste (Ctrl+V) stays allowed in inputs; typing untouched.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    if (!['c', 'x', 'a', 'u', 's'].includes(e.key.toLowerCase())) return
    if (!isEditable(e.target)) e.preventDefault()
  })
}
