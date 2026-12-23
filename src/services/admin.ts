import { loadFirebase } from './firebase'
import type { Track } from '../types'
import { cleanTitle, creditLine } from '../utils/format'

/**
 * Admin + presence + global stats (Firebase RTDB).
 *
 * Admin is exactly one account (ADMIN_EMAIL below — the single place
 * it appears in code; a client gate cannot hide it, rules enforce it).
 * The client-side
 * gate only hides UI — real protection is the RTDB rules in README
 * ("Admin section"), which let only that email read users/presence/stats.
 *
 * Data (minimised — nothing here should identify a guest):
 *   presence/{ephemeralSessionId}  {name, guest, page-section, device,
 *     startedAt, lastSeen} — no uid/email/raw-UA, onDisconnect removed
 *   users/{uid}/profile   registered user profile (written on login)
 *   stats/plays           global play counter (no user data)
 *   stats/days/{yyyy-mm-dd}/plays + songs/{trackId} {title,artist,count}
 */
export const ADMIN_EMAIL = 'work06731@gmail.com'

export const isAdminEmail = (email?: string | null) =>
  !!email && email.trim().toLowerCase() === ADMIN_EMAIL

/**
 * Full admin check: the admin email AND a verified address, so someone
 * registering the admin email with email/password (unverified) cannot
 * unlock the admin UI or download. Google sign-in is always verified.
 * RTDB rules should mirror this with auth.token.email_verified == true.
 */
export const isAdminUser = (
  user?: { email?: string | null; emailVerified?: boolean } | null,
) => isAdminEmail(user?.email) && user?.emailVerified === true

export interface PresenceEntry {
  /** Display name only — no uid/email in presence (data minimisation). */
  name: string
  guest: boolean
  /** Coarse route section only (e.g. "/artist"), never the full path. */
  page: string
  startedAt: number
  lastSeen: number
  /** Coarse "Android · Chrome" style label, never the raw user-agent. */
  device: string
  // Legacy fields from older builds; new writes never set them.
  uid?: string
  email?: string
  ua?: string
}

export interface UserProfile {
  uid: string
  name: string
  email: string
  photoURL: string | null
  provider: string
  createdAt: number
  lastSeen: number
  loginCount: number
}

let sessionId: string | null = null
let heartbeat: ReturnType<typeof setInterval> | null = null
let currentPage = '/'
let presenceStartedAt = Date.now()
let identity: { name: string; guest: boolean } = {
  name: 'Guest',
  guest: true,
}

/**
 * Ephemeral per-tab session id: kept in memory + sessionStorage only,
 * never localStorage — it must not become a cross-visit tracking id.
 * Also purge the legacy persistent id older builds stored.
 */
function getSessionId(): string {
  if (sessionId) return sessionId
  try {
    localStorage.removeItem('vibeify-session-id')
    sessionId = sessionStorage.getItem('vibeify-session-id')
    if (sessionId && !/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) sessionId = null
    if (!sessionId) {
      sessionId =
        crypto.randomUUID?.() ??
        Math.random().toString(36).slice(2, 12) + Date.now().toString(36)
      sessionStorage.setItem('vibeify-session-id', sessionId)
    }
  } catch {
    sessionId = Math.random().toString(36).slice(2, 14)
  }
  return sessionId
}

/** "/artist/Arijit%20Singh" -> "/artist" (section only, no names/queries). */
const coarsePage = (page: string) => {
  const seg = page.split('/').filter(Boolean)[0]
  return seg ? `/${seg.slice(0, 24)}` : '/'
}

const shortUa = () => {
  const ua = navigator.userAgent
  const device = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac/i.test(ua)
          ? 'Mac'
          : 'Web'
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Safari\//.test(ua)
        ? 'Safari'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : 'Browser'
  return `${device} · ${browser}`
}

async function writePresence(started: boolean) {
  try {
    const [{ db }, { ref, set, update, onDisconnect }] = await Promise.all([
      loadFirebase(),
      import('firebase/database'),
    ])
    const node = ref(db, `presence/${getSessionId()}`)
    void onDisconnect(node).remove()
    const base: PresenceEntry = {
      ...identity,
      page: coarsePage(currentPage),
      startedAt: presenceStartedAt,
      lastSeen: Date.now(),
      device: shortUa(),
    }
    if (started) await set(node, base)
    else
      await update(node, {
        ...identity,
        page: coarsePage(currentPage),
        lastSeen: Date.now(),
        device: shortUa(),
        // Scrub legacy identity fields if an older build wrote them here.
        uid: null,
        email: null,
        ua: null,
      })
  } catch {
    /* presence is best-effort — never break the app */
  }
}

/** Start presence (call once from Layout). Heartbeat every 30s. */
export function startPresence(page: string) {
  currentPage = page
  void writePresence(true)
  if (!heartbeat) {
    heartbeat = setInterval(() => {
      if (document.visibilityState === 'visible') void writePresence(false)
    }, 30_000)
  }
}

export function updatePresencePage(page: string) {
  if (page === currentPage) return
  currentPage = page
  void writePresence(false)
}

/**
 * Called on auth change. Only the display name is kept for presence —
 * uid/email are deliberately NOT written to the presence node (the
 * registered-users table already holds them under admin-only rules).
 */
export function setPresenceIdentity(
  user: { displayName: string } | null,
) {
  identity = user
    ? { name: (user.displayName || 'Listener').slice(0, 60), guest: false }
    : { name: 'Guest', guest: true }
  void writePresence(false)
}

/** Write/refresh users/{uid}/profile on login. */
export async function recordUserProfile(user: {
  uid: string
  displayName: string
  email: string
  photoURL: string | null
  provider: string
}) {
  try {
    const [{ db }, { ref, get, update }] = await Promise.all([
      loadFirebase(),
      import('firebase/database'),
    ])
    const node = ref(db, `users/${user.uid}/profile`)
    const snap = await get(node)
    const prev = snap.exists() ? (snap.val() as Partial<UserProfile>) : null
    const now = Date.now()
    await update(node, {
      name: user.displayName,
      email: user.email,
      photoURL: user.photoURL,
      provider: user.provider,
      createdAt:
        Number.isFinite(prev?.createdAt) && (prev?.createdAt as number) > 0
          ? (prev?.createdAt as number)
          : now,
      lastSeen: now,
      loginCount:
        (Number.isFinite(prev?.loginCount) && (prev?.loginCount as number) > 0
          ? Math.floor(prev?.loginCount as number)
          : 0) + 1,
    })
  } catch {
    /* best-effort */
  }
}

const dayKey = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

let lastPlayWrite = 0
/** Global play counter + today's top songs. Throttled, best-effort. */
export function recordGlobalPlay(track: Track) {
  if (!track?.id || /[.$#[\]/]/.test(track.id)) return
  const now = Date.now()
  if (now - lastPlayWrite < 3000) return
  lastPlayWrite = now
  void (async () => {
    try {
      const [{ db }, { ref, runTransaction, update }] = await Promise.all([
        loadFirebase(),
        import('firebase/database'),
      ])
      const inc = (v: unknown) =>
        (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0) + 1
      const day = dayKey()
      await Promise.all([
        runTransaction(ref(db, 'stats/plays'), inc),
        runTransaction(ref(db, `stats/days/${day}/plays`), inc),
        runTransaction(
          ref(db, `stats/days/${day}/songs/${track.id}/count`),
          inc,
        ),
      ])
      await update(ref(db, `stats/days/${day}/songs/${track.id}`), {
        title: cleanTitle(track.title),
        artist: creditLine(track),
        artwork: track.artwork ?? '',
      })
    } catch {
      /* stats are best-effort */
    }
  })()
}

export { dayKey }
