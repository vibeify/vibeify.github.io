/**
 * Pure input-validation helpers for every write boundary that leaves
 * this device (Firebase RTDB, admin config) or comes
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
