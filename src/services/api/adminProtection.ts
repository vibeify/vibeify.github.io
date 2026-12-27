/**
 * API Protection admin client: talks to Krishna's own API gateway
 * admin endpoints (bans, abuse stats, unblock, anti-spam toggle).
 *
 * The admin token is supplied by the admin at runtime and kept only
 * in memory / sessionStorage by the Admin page. It is sent solely to
 * the own API host in the X-Admin-Token header — never in a URL,
 * never logged, never hardcoded.
 */

export const ADMIN_API_BASE = 'https://vibeify-backup-api.rishabh951932.workers.dev'

export interface ApiBan {
  identityHash: string
  /** Banned IP address, present when the API provides it (admin-only). */
  ip?: string
  reason?: string
  strikes: number
  bannedAt?: string
  expiresAt: string
  retryAfterSec: number
}

export type ActiveUserStatus = 'normal' | 'warning' | 'restricted' | 'banned'

export interface ActiveUser {
  ip?: string
  identityHash: string
  firstSeen?: string
  lastSeen?: string
  requests: number
  lastEndpoint?: string
  status: ActiveUserStatus
}

export interface ApiProtectionStats {
  totalRequests: number
  blockedRequests: number
  rateLimitViolations: number
  cacheHitRatio: number | null
  activeBans: number
  quotaMode: string
  quotaUsedPct: number | null
  quotaRemaining: number | null
}

export interface AntispamConfig {
  enabled: boolean
  warnPoints: number
  restrictPoints: number
  banPoints: number
  restrictSec: number
  banMinutes: number
}

export class AdminApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type FetchFn = typeof fetch

async function adminFetch(
  token: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
  fetchFn: FetchFn = fetch,
): Promise<Record<string, unknown>> {
  let res: Response
  try {
    res = await fetchFn(`${ADMIN_API_BASE}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        'X-Admin-Token': token,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    })
  } catch {
    throw new AdminApiError(0, 'API unreachable — check your connection and try again.')
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (res.status === 401) throw new AdminApiError(401, 'Wrong admin password.')
  if (res.status === 404) {
    throw new AdminApiError(404, 'Admin protection is not configured on the API yet.')
  }
  if (!res.ok) {
    const msg = typeof data?.message === 'string' ? data.message : 'Request failed. Try again.'
    throw new AdminApiError(res.status, msg)
  }
  return data ?? {}
}

const asNum = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0
const asNumOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null

export async function loadBans(token: string, fetchFn?: FetchFn): Promise<ApiBan[]> {
  const data = await adminFetch(token, '/api/admin/bans', {}, fetchFn)
  const bans = Array.isArray(data.bans) ? data.bans : []
  return bans
    .filter((b): b is Record<string, unknown> =>
      !!b && typeof b === 'object' &&
      typeof (b as Record<string, unknown>).identityHash === 'string')
    .map((b) => ({
      identityHash: b.identityHash as string,
      ip: typeof b.ip === 'string' && b.ip.trim() && b.ip.trim().length <= 64
        ? b.ip.trim()
        : undefined,
      reason: typeof b.reason === 'string' ? b.reason : undefined,
      strikes: asNum(b.strikes),
      bannedAt: typeof b.bannedAt === 'string' ? b.bannedAt : undefined,
      expiresAt: typeof b.expiresAt === 'string' ? b.expiresAt : '',
      retryAfterSec: asNum(b.retryAfterSec),
    }))
}

const cleanIp = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() && v.trim().length <= 64 ? v.trim() : undefined

/**
 * Active users seen recently by the gateway. Returns null when the
 * deployed worker does not have the endpoint yet (404), so the admin
 * panel can show a clean note instead of an error.
 */
export async function loadActiveUsers(
  token: string,
  fetchFn?: FetchFn,
): Promise<ActiveUser[] | null> {
  let data: Record<string, unknown>
  try {
    data = await adminFetch(token, '/api/admin/active', {}, fetchFn)
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 404) return null
    throw e
  }
  const active = Array.isArray(data.active) ? data.active : []
  const statuses: ActiveUserStatus[] = ['normal', 'warning', 'restricted', 'banned']
  return active
    .filter((u): u is Record<string, unknown> =>
      !!u && typeof u === 'object' &&
      typeof (u as Record<string, unknown>).identityHash === 'string')
    .map((u) => ({
      ip: cleanIp(u.ip),
      identityHash: u.identityHash as string,
      firstSeen: typeof u.firstSeen === 'string' ? u.firstSeen : undefined,
      lastSeen: typeof u.lastSeen === 'string' ? u.lastSeen : undefined,
      requests: asNum(u.requests),
      lastEndpoint: typeof u.lastEndpoint === 'string' ? u.lastEndpoint : undefined,
      status: statuses.includes(u.status as ActiveUserStatus)
        ? (u.status as ActiveUserStatus)
        : 'normal',
    }))
}

export async function loadStats(
  token: string,
  fetchFn?: FetchFn,
): Promise<ApiProtectionStats> {
  const data = await adminFetch(token, '/api/admin/stats', {}, fetchFn)
  const cache = (data.cache ?? {}) as Record<string, unknown>
  const abuse = (data.abuse ?? {}) as Record<string, unknown>
  const quota = (data.quota ?? {}) as Record<string, unknown>
  return {
    totalRequests: asNum(data.totalRequestsThisIsolate),
    blockedRequests: asNum(data.blockedRequests),
    rateLimitViolations: asNum(data.rateLimitViolations),
    cacheHitRatio: asNumOrNull(cache.hitRatio),
    activeBans: asNum(abuse.activeBans),
    quotaMode: typeof quota.mode === 'string' ? quota.mode : 'normal',
    quotaUsedPct: asNumOrNull(quota.estimatedUsedPct),
    quotaRemaining: asNumOrNull(quota.estimatedRemainingToday),
  }
}

export async function loadAntispamConfig(
  token: string,
  fetchFn?: FetchFn,
): Promise<AntispamConfig> {
  const data = await adminFetch(token, '/api/admin/antispam', {}, fetchFn)
  const cfg = (data.config ?? {}) as Record<string, unknown>
  return {
    enabled: cfg.enabled !== false,
    warnPoints: asNum(cfg.warnPoints),
    restrictPoints: asNum(cfg.restrictPoints),
    banPoints: asNum(cfg.banPoints),
    restrictSec: asNum(cfg.restrictSec),
    banMinutes: asNum(cfg.banMinutes),
  }
}

export async function unblockBan(
  token: string,
  identityHash: string,
  fetchFn?: FetchFn,
): Promise<boolean> {
  const data = await adminFetch(
    token,
    '/api/admin/unblock',
    { method: 'POST', body: { identityHash } },
    fetchFn,
  )
  return data.unblocked === true
}

export async function setAntispamEnabled(
  token: string,
  enabled: boolean,
  fetchFn?: FetchFn,
): Promise<AntispamConfig> {
  const data = await adminFetch(
    token,
    '/api/admin/antispam',
    { method: 'POST', body: { enabled } },
    fetchFn,
  )
  const cfg = (data.config ?? {}) as Record<string, unknown>
  return {
    enabled: cfg.enabled !== false,
    warnPoints: asNum(cfg.warnPoints),
    restrictPoints: asNum(cfg.restrictPoints),
    banPoints: asNum(cfg.banPoints),
    restrictSec: asNum(cfg.restrictSec),
    banMinutes: asNum(cfg.banMinutes),
  }
}
