/**
 * Pure input-validation helpers for every write boundary that leaves
 * this device (Firebase RTDB, party queue, admin config) or comes
 * back from untrusted storage/API data.
 *
 * Client validation is NOT a security boundary — RTDB rules enforce
 * the same shapes server-side. This layer exists so legitimate writes
 * are always in-shape (one bad field must not reject a whole update)
 * and so hostile/corrupt data is bounded before it reaches the UI.
 * No dependencies, unit-tested in tests/security.test.mjs.
 */

/** Trim, strip control characters, bound length. Never throws. */
export function cleanText(v: unknown, max: number, fallback = ''): string {
  if (typeof v !== 'string') return fallback
  const out = v
    .split('')
    .filter((c) => {
      const n = c.charCodeAt(0)
      return n >= 32 && n !== 127
    })
    .join('')
    .trim()
    .slice(0, max)
  return out || fallback
}

export const cleanDisplayName = (v: unknown, fallback = 'Listener') =>
  cleanText(v, 60, fallback)

export const cleanPlaylistName = (v: unknown) =>
  cleanText(v, 80, 'Untitled playlist')

export const cleanPlaylistDescription = (v: unknown) => cleanText(v, 300)

/** https URL with a real host, bounded length. '' when not usable. */
export function safeHttpsUrl(v: unknown, max = 2048): string {
  if (typeof v !== 'string') return ''
  const u = v.trim()
  if (!u || u.length > max) return ''
  try {
    const parsed = new URL(u)
    if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) return ''
    // Credentials in a URL are never legitimate artwork/share data.
    if (parsed.username || parsed.password) return ''
    return u
  } catch {
    return ''
  }
}

/* ---------------- Party codes ---------------- */

export const PARTY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const PARTY_CODE_LENGTH = 8

/**
 * Party code from random bytes with rejection sampling (bytes >= 248
 * are skipped so every alphabet symbol is equally likely: 248 = 8*31).
 * Pure so tests can drive it with fixed bytes. Returns '' when the
 * byte source runs dry before the code is complete.
 */
export function partyCodeFromBytes(bytes: Uint8Array, length = PARTY_CODE_LENGTH): string {
  let out = ''
  for (const b of bytes) {
    if (out.length >= length) break
    if (b >= 248) continue
    out += PARTY_CODE_ALPHABET[b % PARTY_CODE_ALPHABET.length]
  }
  return out.length === length ? out : ''
}

/**
 * Cryptographically random party code (8 chars over a 31-symbol
 * alphabet ≈ 852 billion codes). The code is the invite: anyone
 * signed in who knows it can join, so it must be unguessable —
 * Math.random codes were predictable and only 6 chars.
 */
export function generatePartyCode(): string {
  const buf = new Uint8Array(64)
  crypto.getRandomValues(buf)
  return partyCodeFromBytes(buf) || partyCodeFromBytes(crypto.getRandomValues(new Uint8Array(64)))
}

export const normalizePartyCode = (raw: string) =>
  (typeof raw === 'string' ? raw : '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, PARTY_CODE_LENGTH)

/** New codes are 8 chars; 6-char codes are legacy local parties. */
export const isValidPartyCode = (code: string) =>
  /^[A-Z0-9]{8}$/.test(code) || /^[A-Z0-9]{6}$/.test(code)

/* ---------------- Party votes ---------------- */

/**
 * Vote-once toggle: a voter id appears at most once, toggling removes
 * only that voter. Remote shape is a map {uid: true} so RTDB rules
 * can enforce voters/{auth.uid} writes; this list form is the
 * in-memory representation.
 */
export function toggleVoter(voters: readonly string[], voterId: string): string[] {
  const clean = [...new Set(voters.filter((v) => typeof v === 'string' && v))]
  if (!voterId) return clean
  return clean.includes(voterId)
    ? clean.filter((v) => v !== voterId)
    : [...clean, voterId]
}

export const votersToMap = (voters: readonly string[]): Record<string, true> =>
  Object.fromEntries(
    [...new Set(voters.filter((v) => typeof v === 'string' && v))].map((v) => [v, true as const]),
  )

/** Accept both the new {uid: true} map and the legacy string array. */
export function votersFromRemote(raw: unknown): string[] {
  if (Array.isArray(raw))
    return [...new Set(raw.filter((v): v is string => typeof v === 'string' && !!v))].slice(0, 200)
  if (raw && typeof raw === 'object')
    return Object.entries(raw as Record<string, unknown>)
      .filter(([, v]) => v === true)
      .map(([k]) => k)
      .slice(0, 200)
  return []
}

/* ---------------- Admin site config ---------------- */

export interface SiteConfigPatch {
  siteEnabled?: boolean
  downloadForAll?: boolean
  adsEnabled?: boolean
  adsAdBreak?: boolean
  dailyOneAd?: boolean
  adBreakEverySongs?: number
  adSkipAfterSec?: number
  adsensePublisherId?: string
  adsenseSlotId?: string
}

const CONFIG_BOOLEANS = [
  'siteEnabled',
  'downloadForAll',
  'adsEnabled',
  'adsAdBreak',
  'dailyOneAd',
] as const

/**
 * Validate an admin config patch before it is written: unknown keys
 * dropped, booleans must be booleans, numbers clamped to the ranges
 * RTDB rules enforce, AdSense ids must match their real shapes.
 * Returns null when nothing valid remains (caller must not write).
 */
export function validateSiteConfigPatch(patch: unknown): SiteConfigPatch | null {
  if (!patch || typeof patch !== 'object') return null
  const src = patch as Record<string, unknown>
  const out: SiteConfigPatch = {}
  for (const key of CONFIG_BOOLEANS) {
    if (typeof src[key] === 'boolean') out[key] = src[key]
  }
  const num = (key: 'adBreakEverySongs' | 'adSkipAfterSec', max: number) => {
    const v = src[key]
    if (typeof v === 'number' && Number.isFinite(v))
      out[key] = Math.min(max, Math.max(0, Math.round(v)))
  }
  num('adBreakEverySongs', 20)
  num('adSkipAfterSec', 30)
  if (typeof src.adsensePublisherId === 'string') {
    const v = src.adsensePublisherId.trim()
    if (v === '' || /^ca-pub-\d{10,20}$/.test(v)) out.adsensePublisherId = v
  }
  if (typeof src.adsenseSlotId === 'string') {
    const v = src.adsenseSlotId.trim()
    if (v === '' || /^\d{6,20}$/.test(v)) out.adsenseSlotId = v
  }
  return Object.keys(out).length ? out : null
}
