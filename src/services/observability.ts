/**
 * Privacy-safe, zero-cost observability.
 *
 * No third-party analytics/error service and nothing leaves the device:
 * a small ring buffer of sanitized errors + coarse web-vitals aggregates
 * in localStorage, surfaced only in the admin Diagnostics section on
 * this device. Messages are scrubbed of URLs, emails and long tokens,
 * and only the hash route path (never the query) is recorded.
 */

export interface ErrorRecord {
  kind: string
  message: string
  route: string
  at: number
  count: number
}

export interface Vitals {
  lcpMs: number | null
  cls: number | null
  longTasks: number
  longTaskMs: number
  at: number
}

const ERROR_KEY = 'vibeify:diagnostics:errors:v1'
const VITALS_KEY = 'vibeify:diagnostics:vitals:v1'
const MAX_ERRORS = 50

const sanitize = (raw: unknown): string => {
  const text = raw instanceof Error ? `${raw.name}: ${raw.message}` : String(raw ?? 'Unknown error')
  return text
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
}

const routePath = (): string => {
  try {
    return (window.location.hash.replace(/^#/, '').split('?')[0] || '/').slice(0, 80)
  } catch {
    return '/'
  }
}

let memoryLog: ErrorRecord[] | null = null

export function getErrorLog(): ErrorRecord[] {
  if (memoryLog) return memoryLog
  memoryLog = []
  try {
    const parsed = JSON.parse(localStorage.getItem(ERROR_KEY) || '[]') as unknown
    if (Array.isArray(parsed)) {
      memoryLog = parsed
        .filter(
          (e): e is ErrorRecord =>
            !!e && typeof e === 'object' &&
            typeof (e as ErrorRecord).kind === 'string' &&
            typeof (e as ErrorRecord).message === 'string' &&
            Number.isFinite((e as ErrorRecord).at),
        )
        .slice(0, MAX_ERRORS)
    }
  } catch {
    /* storage blocked — memory buffer still works */
  }
  return memoryLog
}

let persistTimer: ReturnType<typeof setTimeout> | null = null
function persistErrors() {
  if (persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    try {
      localStorage.setItem(ERROR_KEY, JSON.stringify(getErrorLog()))
    } catch {
      /* full/blocked */
    }
  }, 500)
}

const isNoise = (message: string) =>
  /AbortError|aborted|ResizeObserver loop|Load failed|play\(\) request was interrupted/i.test(message)

/** Record one sanitized error. Identical repeats fold into a count. */
export function recordError(kind: string, error: unknown): void {
  try {
    const message = sanitize(error)
    if (!message || isNoise(message)) return
    const log = getErrorLog()
    const route = routePath()
    const existing = log.find((e) => e.kind === kind && e.message === message && e.route === route)
    if (existing) {
      existing.count += 1
      existing.at = Date.now()
    } else {
      log.unshift({ kind: kind.slice(0, 40), message, route, at: Date.now(), count: 1 })
      if (log.length > MAX_ERRORS) log.length = MAX_ERRORS
    }
    persistErrors()
  } catch {
    /* observability must never break the app */
  }
}

export function clearErrorLog(): void {
  memoryLog = []
  try {
    localStorage.removeItem(ERROR_KEY)
  } catch {
    /* ignore */
  }
}

export function getVitals(): Vitals | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(VITALS_KEY) || 'null') as Vitals | null
    return parsed && typeof parsed === 'object' && Number.isFinite(parsed.at) ? parsed : null
  } catch {
    return null
  }
}

let installed = false

/**
 * Global error capture + lightweight vitals (LCP / CLS / long tasks).
 * Chunk-load failures after a deploy get one guarded auto-reload so a
 * stale tab recovers instead of sitting on a broken screen.
 */
export function installObservability(): void {
  if (installed || typeof window === 'undefined') return
  installed = true

  window.addEventListener('error', (e) => {
    // Resource errors (img/script) are handled by their own fallbacks.
    if (e.target && e.target !== window) return
    recordError('window', e.error ?? e.message)
    maybeRecoverChunk(e.message)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason as { name?: string; message?: string } | null
    if (reason?.name === 'AbortError') {
      e.preventDefault()
      return
    }
    recordError('promise', e.reason)
    maybeRecoverChunk(reason?.message || '')
  })

  // Coarse vitals, aggregated locally; observers are cheap and passive.
  const vitals: Vitals = { lcpMs: null, cls: 0, longTasks: 0, longTaskMs: 0, at: Date.now() }
  let dirty = false
  const flush = () => {
    if (!dirty) return
    dirty = false
    vitals.at = Date.now()
    try {
      localStorage.setItem(VITALS_KEY, JSON.stringify(vitals))
    } catch {
      /* ignore */
    }
  }
  try {
    const observe = (type: string, cb: (entries: PerformanceEntry[]) => void) => {
      try {
        new PerformanceObserver((list) => cb(list.getEntries())).observe({
          type,
          buffered: true,
        } as PerformanceObserverInit)
      } catch {
        /* entry type unsupported (Safari) — skip silently */
      }
    }
    observe('largest-contentful-paint', (entries) => {
      const last = entries[entries.length - 1]
      if (last) {
        vitals.lcpMs = Math.round(last.startTime)
        dirty = true
      }
    })
    observe('layout-shift', (entries) => {
      for (const entry of entries as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) {
          vitals.cls = Math.round(((vitals.cls ?? 0) + entry.value) * 1000) / 1000
          dirty = true
        }
      }
    })
    observe('longtask', (entries) => {
      for (const entry of entries) {
        vitals.longTasks += 1
        vitals.longTaskMs += Math.round(entry.duration)
        dirty = true
      }
    })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush()
    })
    window.addEventListener('pagehide', flush)
  } catch {
    /* no PerformanceObserver */
  }
}

const CHUNK_RELOAD_KEY = 'vibeify:chunk-reload-at'
function maybeRecoverChunk(message: string) {
  if (!/dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(message)) return
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0)
    if (Date.now() - last < 60_000) return // one attempt per minute, never a loop
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
    window.location.reload()
  } catch {
    /* ignore */
  }
}
