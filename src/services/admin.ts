import { loadFirebase } from './firebase'
import type { Track } from '../types'
import { cleanTitle, creditLine } from '../utils/format'

/**
 * Admin + presence + global stats (Firebase RTDB).
 *
 * Admin is exactly one account: work06731@gmail.com. The client-side
 * gate only hides UI — real protection is the RTDB rules in README
 * ("Admin section"), which let only that email read users/presence/stats.
 *
 * Data:
 *   presence/{sessionId}  live sessions (guests too), onDisconnect removed
 *   users/{uid}/profile   registered user profile (written on login)
 *   stats/plays           global play counter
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
  uid: string
  name: string
  email: string
  page: string
  startedAt: number
  lastSeen: number
  ua: string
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

const SESSION_KEY = 'vibeify-session-id'
let sessionId: string | null = null
let heartbeat: ReturnType<typeof setInterval> | null = null
let currentPage = '/'
let identity: { uid: string; name: string; email: string } = {
  uid: 'guest',
  name: 'Guest',
  email: '',
}

function getSessionId(): string {
  if (sessionId) return sessionId
  try {
    sessionId = localStorage.getItem(SESSION_KEY)
    if (!sessionId) {
      sessionId =
        Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
      localStorage.setItem(SESSION_KEY, sessionId)
    }
  } catch {
    sessionId = Math.random().toString(36).slice(2, 12)
  }
  return sessionId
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
      page: currentPage,
      startedAt: Date.now(),
      lastSeen: Date.now(),
      ua: shortUa(),
    }
    if (started) await set(node, base)
    else
      await update(node, {
        ...identity,
        page: currentPage,
        lastSeen: Date.now(),
        ua: shortUa(),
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

/** Called on auth change so presence shows name/email when logged in. */
export function setPresenceIdentity(
  user: { uid: string; displayName: string; email: string } | null,
) {
  identity = user
    ? { uid: user.uid, name: user.displayName, email: user.email }
    : { uid: 'guest', name: 'Guest', email: '' }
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
      createdAt: prev?.createdAt ?? now,
      lastSeen: now,
      loginCount: (prev?.loginCount ?? 0) + 1,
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
  const now = Date.now()
  if (now - lastPlayWrite < 3000) return
  lastPlayWrite = now
  void (async () => {
    try {
      const [{ db }, { ref, runTransaction, update }] = await Promise.all([
        loadFirebase(),
        import('firebase/database'),
      ])
      const inc = (v: unknown) => (typeof v === 'number' ? v : 0) + 1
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
