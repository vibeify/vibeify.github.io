import { createJSONStorage, type StateStorage } from 'zustand/middleware'

/**
 * localStorage that never throws: quota-full / private-mode writes are
 * swallowed (app keeps working in-memory) instead of crashing a store
 * update. Reads that fail behave like empty storage.
 */
const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      const raw = localStorage.getItem(name)
      if (raw == null) return null
      // Corrupt/tampered data recovery: persisted zustand payloads must be
      // JSON objects with an object `state`. Anything else is dropped so
      // the store rehydrates from clean defaults instead of crashing.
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
      return raw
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
    try {
      localStorage.setItem(name, value)
    } catch {
      // Quota exceeded: drop the bulkiest cache we own and retry once.
      try {
        localStorage.removeItem('vibeify:artist-images:v1')
        localStorage.setItem(name, value)
      } catch {
        /* still full/blocked — in-memory state remains correct */
      }
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name)
    } catch {
      /* ignore */
    }
  },
}

export const safeJSONStorage = () => createJSONStorage(() => safeStorage)
