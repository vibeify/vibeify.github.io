import { recordError } from '../observability.ts'

/**
 * Centralized HTTP client for every catalog/lyrics/artist API call.
 *
 * One place owns: per-host rate limiting (concurrency + start spacing),
 * timeouts, bounded retry with backoff+jitter (429/5xx/network only),
 * in-flight de-duplication, and a versioned memory + IndexedDB TTL
 * cache with stale-if-error fallback.
 *
 * This is the client-side equivalent of a backend cache layer: the site
 * is static on GitHub Pages, so there is no server to cache on — TTL
 * caching lives here instead. Cache keys are hashed, so search terms
 * and song titles are never stored in plain text. Stream URLs and
 * anything authenticated are never persisted (callers opt in per call).
 */

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export interface HttpOptions {
  signal?: AbortSignal
  timeoutMs?: number
  /** Extra attempts after the first, for retryable failures only. */
  retries?: number
  headers?: Record<string, string>
  /** Return null instead of throwing on 404 (lyrics misses). */
  allow404?: boolean
  /** Fresh-cache lifetime. Omit/0 = no caching. */
  cacheTtlMs?: number
  /** After expiry, still serve this long when the network fails. */
  staleTtlMs?: number
  /** Only cache payloads that pass (e.g. non-empty result lists). */
  shouldCache?: (data: unknown) => boolean
  /** Share one in-flight request for identical URLs. Default true. */
  dedupe?: boolean
  /** Caller already holds this host's rate-limit slot (Deezer JSONP
   *  fallback) — acquiring again could deadlock at full concurrency. */
  skipRateLimit?: boolean
  /** Playback stream resolution jumps ahead of queued search/catalog
   *  calls for the same host, so a song never waits behind browsing. */
  priority?: 'high' | 'normal'
  /** Stale-while-revalidate: serve the stale entry instantly and
   *  refresh the cache in the background (UI never waits or flickers;
   *  the next read gets fresh data). */
  swr?: boolean
  /** Internal: background revalidation — skip cache read, still write. */
  refresh?: boolean
}

interface CacheEntry {
  v: 1
  exp: number
  staleExp: number
  data: unknown
}

/* ---------------- per-host rate limiting ---------------- */

interface HostState {
  active: number
  lastStart: number
  queue: { grant: () => void; high: boolean }[]
  ok: number
  fail: number
  lastLatencyMs: number | null
  lastErrorAt: number | null
  lastOkAt: number | null
  /** After a 429 the host rests until this time; non-essential calls
   *  fail fast / serve cache instead of hammering a limited API. */
  cooldownUntil: number
  quotaMode: QuotaMode
  quotaModeUntil: number
  quotaUsedPct: number | null
}

export type QuotaMode = 'normal' | 'warning' | 'strict' | 'emergency'

const HOST_LIMITS: Record<string, { concurrency: number; spacingMs: number }> = {
  'vibeify-backup-api.rishabh951932.workers.dev': { concurrency: 4, spacingMs: 60 },
  'lrclib.net': { concurrency: 4, spacingMs: 40 },
  'api.lyrics.ovh': { concurrency: 2, spacingMs: 150 },
  'api.deezer.com': { concurrency: 4, spacingMs: 60 },
  'itunes.apple.com': { concurrency: 4, spacingMs: 80 },
  // MusicBrainz asks for <=1 req/s per client; ListenBrainz/Wikipedia
  // are gentle public APIs — keep bursts small, cache does the rest.
  'musicbrainz.org': { concurrency: 1, spacingMs: 1100 },
  'labs.api.listenbrainz.org': { concurrency: 2, spacingMs: 300 },
  'en.wikipedia.org': { concurrency: 3, spacingMs: 100 },
}
const DEFAULT_LIMIT = { concurrency: 4, spacingMs: 60 }

const hosts = new Map<string, HostState>()
const hostState = (host: string): HostState => {
  let s = hosts.get(host)
  if (!s) {
    s = { active: 0, lastStart: 0, queue: [], ok: 0, fail: 0, lastLatencyMs: null, lastErrorAt: null, lastOkAt: null, cooldownUntil: 0, quotaMode: 'normal', quotaModeUntil: 0, quotaUsedPct: null }
    hosts.set(host, s)
  }
  return s
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

/**
 * Run `fn` under the host's concurrency + spacing budget. Also used for
 * non-fetch transports (Deezer JSONP) so every outbound call is limited
 * in one place. Aborted waiters leave the queue without consuming a slot.
 */
export async function withRateLimit<T>(
  host: string,
  fn: () => Promise<T>,
  signal?: AbortSignal,
  priority: 'high' | 'normal' = 'normal',
): Promise<T> {
  const limit = HOST_LIMITS[host] ?? DEFAULT_LIMIT
  const s = hostState(host)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (s.active >= limit.concurrency) {
    await new Promise<void>((resolve, reject) => {
      const entry = {
        high: priority === 'high',
        grant: () => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        },
      }
      const onAbort = () => {
        const i = s.queue.indexOf(entry)
        if (i >= 0) s.queue.splice(i, 1)
        reject(new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      s.queue.push(entry)
    })
  }
  // A granted waiter already owns the slot (handed over in finally
  // below without decrementing), so only fresh entrants increment.
  // The old decrement-then-grant let a new caller slip in during the
  // gap and exceed the host concurrency cap.
  const queued = s.active >= limit.concurrency
  if (!queued) s.active += 1
  try {
    const wait = s.lastStart + limit.spacingMs - Date.now()
    if (wait > 0) await sleep(wait, signal)
    s.lastStart = Date.now()
    return await fn()
  } finally {
    // Playback (high) waiters take the freed slot before browsing calls.
    const hi = s.queue.findIndex((e) => e.high)
    const next = hi >= 0 ? s.queue.splice(hi, 1)[0] : s.queue.shift()
    if (next) next.grant() // hand the slot over; active count unchanged
    else s.active -= 1
  }
}

/* ---------------- health snapshot (admin diagnostics) ---------------- */

export interface HostHealth {
  host: string
  ok: number
  fail: number
  lastLatencyMs: number | null
  lastOkAt: number | null
  lastErrorAt: number | null
}

export const getApiHealth = (): HostHealth[] =>
  [...hosts.entries()].map(([host, s]) => ({
    host,
    ok: s.ok,
    fail: s.fail,
    lastLatencyMs: s.lastLatencyMs,
    lastOkAt: s.lastOkAt,
    lastErrorAt: s.lastErrorAt,
  }))

/* ---------------- gateway session + quota awareness ---------------- */

/** Krishna's own API — the only host that receives the session header. */
export const OWN_API_HOST = 'vibeify-backup-api.rishabh951932.workers.dev'
const SESSION_KEY = 'vibeify-session-v1'
let sessionId: string | null = null

/**
 * Stable anonymous session id for gateway quotas. Random only — no
 * personal data, never an identity credential (the gateway must not
 * trust it as authentication). Persisted so one listener counts once.
 */
export function getSessionId(): string {
  if (sessionId) return sessionId
  try {
    const saved = localStorage.getItem(SESSION_KEY)
    if (saved && /^[A-Za-z0-9-]{16,64}$/.test(saved)) return (sessionId = saved)
  } catch { /* private mode — in-memory id below */ }
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`
  sessionId = id
  try { localStorage.setItem(SESSION_KEY, id) } catch { /* ignore */ }
  return id
}

export interface QuotaState {
  host: string
  mode: QuotaMode
  usedPct: number | null
  cooldownMsLeft: number
}

/** Last quota signal the gateway sent for a host (admin diagnostics). */
export function getQuotaState(host: string = OWN_API_HOST): QuotaState {
  const s = hostState(host)
  const mode = s.quotaModeUntil > Date.now() ? s.quotaMode : 'normal'
  return {
    host,
    mode,
    usedPct: mode === 'normal' ? null : s.quotaUsedPct,
    cooldownMsLeft: Math.max(0, s.cooldownUntil - Date.now()),
  }
}

const modeForPct = (pct: number): QuotaMode =>
  pct >= 90 ? 'emergency' : pct >= 80 ? 'strict' : pct >= 70 ? 'warning' : 'normal' // 90%+ blocks non-essential client-side

/** Read gateway quota headers (mode and/or used %) off any response. */
function noteQuotaHeaders(host: string, headers: Headers): void {
  const rawMode = headers.get('x-vibeify-quota-mode')?.toLowerCase()
  const rawPct = Number(headers.get('x-vibeify-quota-used-pct'))
  const pct = Number.isFinite(rawPct) && rawPct >= 0 && rawPct <= 100 ? rawPct : null
  if (!rawMode && pct === null) return
  const s = hostState(host)
  const mode: QuotaMode =
    rawMode === 'warning' || rawMode === 'strict' || rawMode === 'emergency' || rawMode === 'normal'
      ? rawMode
      : pct !== null
        ? modeForPct(pct)
        : 'normal'
  s.quotaMode = mode
  s.quotaUsedPct = pct
  // A stale signal must not degrade the client forever.
  s.quotaModeUntil = mode === 'normal' ? 0 : Date.now() + 5 * 60 * 1000
}

/** Retry-After in seconds or HTTP-date form -> ms, or null. */
export function parseRetryAfterMs(value: string | null, now = Date.now()): number | null {
  if (!value) return null
  const secs = Number(value)
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000
  const at = Date.parse(value)
  return Number.isFinite(at) ? Math.max(0, at - now) : null
}

/* ---------------- memory + IndexedDB TTL cache ---------------- */

const DB_NAME = 'vibeify-cache-v1'
const STORE = 'kv'
const MAX_ENTRY_BYTES = 512 * 1024
const memoryCache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()

/** FNV-1a hash — cache keys never contain the query/title in plain text. */
const hashKey = (input: string): string => {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}-${input.length}`
}

let dbPromise: Promise<IDBDatabase | null> | null = null
function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

const idbGet = async (key: string): Promise<CacheEntry | null> => {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      req.onsuccess = () => {
        const v = req.result as CacheEntry | undefined
        resolve(v && v.v === 1 && Number.isFinite(v.exp) ? v : null)
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

const idbPut = async (key: string, entry: CacheEntry): Promise<void> => {
  const db = await openDb()
  if (!db) return
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(entry, key)
  } catch {
    /* quota/blocked — memory cache still serves this session */
  }
}

let pruned = false
/** One idle-time sweep per session: drop entries past their stale window. */
function pruneOnce() {
  if (pruned) return
  pruned = true
  const run = async () => {
    const db = await openDb()
    if (!db) return
    try {
      const now = Date.now()
      const store = db.transaction(STORE, 'readwrite').objectStore(STORE)
      const cursorReq = store.openCursor()
      let seen = 0
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor || seen > 2000) return
        seen += 1
        const v = cursor.value as CacheEntry
        if (!v || v.v !== 1 || v.staleExp < now) cursor.delete()
        cursor.continue()
      }
    } catch {
      /* ignore */
    }
  }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => void run(), { timeout: 5000 })
  else setTimeout(() => void run(), 3000)
}

/** Clear the persisted API cache (Settings → clear data). */
export async function clearHttpCache(): Promise<void> {
  memoryCache.clear()
  try {
    if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(DB_NAME)
  } catch {
    /* ignore */
  }
  dbPromise = null
}

async function readCache(key: string): Promise<CacheEntry | null> {
  const mem = memoryCache.get(key)
  if (mem) return mem
  const disk = await idbGet(key)
  if (disk) {
    if (memoryCache.size > 300) memoryCache.delete(memoryCache.keys().next().value as string)
    memoryCache.set(key, disk)
  }
  return disk
}

function writeCache(key: string, data: unknown, ttlMs: number, staleMs: number) {
  try {
    if (JSON.stringify(data).length > MAX_ENTRY_BYTES) return
  } catch {
    return // not serializable
  }
  const now = Date.now()
  const entry: CacheEntry = { v: 1, exp: now + ttlMs, staleExp: now + ttlMs + staleMs, data }
  if (memoryCache.size > 300) memoryCache.delete(memoryCache.keys().next().value as string)
  memoryCache.set(key, entry)
  void idbPut(key, entry)
}

/* ---------------- core request ---------------- */

// 408 (our timeout) is deliberately absent: the full time budget was
// already spent, so an immediate retry only doubles the wait. Callers
// with their own loops (search/stream) decide timeout retries.
const RETRYABLE = new Set([425, 429, 500, 502, 503, 504])

async function attemptOnce(url: string, host: string, opts: HttpOptions): Promise<unknown> {
  const timeoutMs = opts.timeoutMs ?? 10000
  const execute = async () => {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const ctrl = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, timeoutMs)
    const onAbort = () => ctrl.abort()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    const started = performance.now()
    const s = hostState(host)
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        referrerPolicy: 'no-referrer',
        headers:
          host === OWN_API_HOST
            ? { ...opts.headers, 'X-Vibeify-Session': getSessionId() }
            : opts.headers,
      })
      noteQuotaHeaders(host, res.headers)
      s.lastLatencyMs = Math.round(performance.now() - started)
      if (res.status === 404 && opts.allow404) {
        s.ok += 1
        s.lastOkAt = Date.now()
        return null
      }
      if (!res.ok) {
        const err = new HttpError(res.status, `API ${res.status}`)
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'))
        if (retryAfterMs !== null && retryAfterMs > 0) {
          ;(err as HttpError & { retryAfterMs?: number }).retryAfterMs = retryAfterMs
        }
        if (res.status === 429) {
          // Rest the host: later non-essential calls serve cache or
          // fail fast instead of spending more of a limited quota.
          s.cooldownUntil = Date.now() + Math.min(retryAfterMs ?? 15000, 60000)
        }
        throw err
      }
      const data: unknown = await res.json()
      s.ok += 1
      s.lastOkAt = Date.now()
      return data
    } catch (e) {
      if (opts.signal?.aborted) throw e // caller abort: not a failure
      s.fail += 1
      s.lastErrorAt = Date.now()
      if (timedOut) throw new HttpError(408, 'Request timed out. Check your connection and try again.')
      throw e
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
    }
  }
  return opts.skipRateLimit ? execute() : withRateLimit(host, execute, opts.signal, opts.priority)
}

/**
 * GET JSON with rate limiting, timeout, bounded retry, de-duplication
 * and optional TTL cache + stale-if-error. Only https URLs, length
 * capped — callers build URLs with encodeURIComponent as before.
 */
export async function httpJson<T>(url: string, opts: HttpOptions = {}): Promise<T> {
  if (typeof url !== 'string' || url.length > 2048 || !/^https:\/\//i.test(url)) {
    throw new HttpError(0, 'Invalid request')
  }
  const host = new URL(url).host
  const cacheable = !!opts.cacheTtlMs && opts.cacheTtlMs > 0
  const key = cacheable ? hashKey(url) : ''
  pruneOnce()

  let stale: CacheEntry | null = null
  if (cacheable && !opts.refresh) {
    const hit = await readCache(key)
    if (hit && hit.exp > Date.now()) return hit.data as T
    if (hit && hit.staleExp > Date.now()) stale = hit
    if (stale && opts.swr) {
      // Cache-first: answer now, revalidate once in the background
      // (in-flight de-dupe makes repeat calls share that refresh).
      void httpJson(url, { ...opts, signal: undefined, swr: false, refresh: true, retries: 0 }).catch(() => {})
      return stale.data as T
    }
  }

  // One retry loop for both paths (the deduped shared request and a
  // direct call) so backoff/429 rules can never diverge.
  const runWithRetries = async (runOpts: HttpOptions): Promise<unknown> => {
    const retries = Math.max(0, Math.min(runOpts.retries ?? 1, 3))
    let lastErr: unknown
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const data = await attemptOnce(url, host, runOpts)
        if (cacheable && data !== null && (runOpts.shouldCache?.(data) ?? true)) {
          writeCache(key, data, runOpts.cacheTtlMs as number, runOpts.staleTtlMs ?? 0)
        }
        return data
      } catch (e) {
        lastErr = e
        if (runOpts.signal?.aborted) throw e
        const status = e instanceof HttpError ? e.status : 0
        const retryable = status === 0 || RETRYABLE.has(status)
        if (!retryable || attempt === retries) break
        const retryAfterMs = (e as { retryAfterMs?: number }).retryAfterMs
        // Respect Retry-After: a long wait means do not retry at all
        // (the host cooldown now guards later calls), never retry early.
        if (retryAfterMs !== undefined && retryAfterMs > 5000) break
        const backoff = retryAfterMs ?? Math.min(400 * 2 ** attempt, 3000) + Math.random() * 250
        await sleep(backoff, runOpts.signal)
      }
    }
    // Graceful degradation: expired-but-recent cache beats an error
    // screen (offline, provider down, quota exhausted). Caller aborts
    // never reach here.
    if (stale) return stale.data
    recordError('api', `${host} ${lastErr instanceof Error ? lastErr.message : 'request failed'}`)
    throw lastErr
  }

  // Quota gate: during a 429 cooldown or gateway emergency mode,
  // non-essential calls serve stale cache or fail fast with 429 —
  // no network spend. Playback (high) is essential: it waits out a
  // short cooldown, then tries. Strict mode prefers stale over network.
  const gate = async (): Promise<'proceed' | 'stale'> => {
    const hs = hostState(host)
    const coolingMs = hs.cooldownUntil - Date.now()
    const mode = hs.quotaModeUntil > Date.now() ? hs.quotaMode : 'normal'
    if (opts.priority === 'high') {
      if (coolingMs > 0) await sleep(Math.min(coolingMs, 1500), opts.signal)
      return 'proceed'
    }
    if (coolingMs > 0 || mode === 'emergency') {
      if (stale) return 'stale'
      const err = new HttpError(429, 'API rate limited')
      ;(err as HttpError & { retryAfterMs?: number }).retryAfterMs =
        coolingMs > 0 ? coolingMs : 60000
      throw err
    }
    if (mode === 'strict' && stale) return 'stale'
    return 'proceed'
  }

  // De-dupe identical in-flight GETs, including signal-bearing calls
  // (Home rows pass an AbortSignal, recommendations do not — the old
  // signal exclusion fired the same catalog URL twice). The shared
  // request runs without any one caller's signal; a caller that aborts
  // only rejects its own wait, never the shared fetch others need.
  // Joining an in-flight request is free, so it bypasses the gate.
  if (opts.dedupe ?? true) {
    const dedupeKey = hashKey(url)
    let existing = inflight.get(dedupeKey)
    if (!existing) {
      if ((await gate()) === 'stale') return stale!.data as T
      existing = runWithRetries({ ...opts, signal: undefined }).finally(() =>
        inflight.delete(dedupeKey),
      )
      inflight.set(dedupeKey, existing)
    }
    if (!opts.signal) return existing as Promise<T>
    const signal = opts.signal
    return new Promise<T>((resolve, reject) => {
      if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
      const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
      signal.addEventListener('abort', onAbort, { once: true })
      existing.then(
        (v) => { signal.removeEventListener('abort', onAbort); resolve(v as T) },
        (e) => { signal.removeEventListener('abort', onAbort); reject(e) },
      )
    })
  }
  if ((await gate()) === 'stale') return stale!.data as T
  return runWithRetries(opts) as Promise<T>
}
