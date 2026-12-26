import type { PersistStorage, StorageValue } from 'zustand/middleware'

/**
 * localStorage persist storage that never throws and does not churn:
 *
 * - Shallow-skip: zustand persist calls setItem on EVERY store set,
 *   even when the partialized slice is unchanged (player progress
 *   ticks ~1/s, offline download progress many times/s). The old
 *   createJSONStorage path JSON.stringify'd the whole slice (queue,
 *   library, stats) and rewrote localStorage on each of those ticks.
 *   Here the partialized state is shallow-compared field by field
 *   (Object.is) against the last written/pending one; identical
 *   slices skip serialization and the write entirely.
 * - Optional throttle (stats): coalesce writes to at most one per
 *   throttleMs, flushing synchronously on pagehide / tab-hidden so
 *   closing the tab never loses the pending value.
 *
 * Quota-full / private-mode writes are swallowed (app keeps working
 * in-memory) instead of crashing a store update. Reads that fail
 * behave like empty storage.
 */

type Slice = Record<string, unknown>

const shallowEqual = (a: Slice | null, b: Slice): boolean => {
  if (!a) return false
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  return bKeys.every((k) => Object.is(a[k], b[k]))
}

function writeRaw(name: string, value: StorageValue<unknown>): boolean {
  try {
    localStorage.setItem(name, JSON.stringify(value))
    return true
  } catch {
    // Quota exceeded: drop the bulkiest cache we own and retry once.
    try {
      localStorage.removeItem('vibeify:artist-images:v1')
      localStorage.setItem(name, JSON.stringify(value))
      return true
    } catch {
      /* still full/blocked — in-memory state remains correct */
      return false
    }
  }
}

export function safeJSONStorage(opts?: {
  throttleMs?: number
}): PersistStorage<unknown> {
  const throttleMs = opts?.throttleMs ?? 0
  let lastWritten: Slice | null = null
  let pending: { name: string; value: StorageValue<unknown> } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let flushBound = false

  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!pending) return
    const { name, value } = pending
    pending = null
    if (writeRaw(name, value)) lastWritten = { ...(value.state as Slice) }
  }

  const bindFlush = () => {
    if (flushBound || typeof window === 'undefined') return
    flushBound = true
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush()
    })
  }

  return {
    getItem: (name) => {
      try {
        const raw = localStorage.getItem(name)
        if (raw == null) return null
        // Corrupt/tampered data recovery: persisted zustand payloads must
        // be JSON objects with an object `state`. Anything else is
        // dropped so the store rehydrates from clean defaults.
        const parsed: unknown = JSON.parse(raw)
        if (
          typeof parsed !== 'object' ||
          parsed === null ||
          typeof (parsed as { state?: unknown }).state !== 'object' ||
          (parsed as { state?: unknown }).state === null
        ) {
          localStorage.removeItem(name)
          return null
        }
        return parsed as StorageValue<unknown>
      } catch {
        try {
          localStorage.removeItem(name)
        } catch {
          /* ignore */
        }
        return null
      }
    },
    setItem: (name, value) => {
      const state = (value.state ?? {}) as Slice
      // Unchanged slice (progress tick etc.): no stringify, no write.
      if (shallowEqual(pending ? (pending.value.state as Slice) : lastWritten, state))
        return
      if (!throttleMs) {
        if (writeRaw(name, value)) lastWritten = { ...state }
        return
      }
      pending = { name, value }
      bindFlush()
      if (!timer) timer = setTimeout(flush, throttleMs)
    },
    removeItem: (name) => {
      if (pending?.name === name) pending = null
      lastWritten = null
      try {
        localStorage.removeItem(name)
      } catch {
        /* ignore */
      }
    },
  }
}
