import type { User } from 'firebase/auth'
import { create } from 'zustand'
import { GOOGLE_OAUTH_CLIENT_ID, loadFirebase } from '../services/firebase'
import { deleteCloudLibrary, pullAndMerge, setSyncErrorHandler, startSync, stopSync } from '../services/sync'
import { recordUserProfile, setPresenceIdentity } from '../services/admin'
import { useUi } from './ui'
import { scheduleIdle } from '../utils/idle'
import { cleanDisplayName, cleanText, safeHttpsUrl } from '../utils/validate'
import {
  authErrorCode,
  friendlyAuthError,
  googleSignInStrategy,
  shouldFallbackToRedirect,
} from '../utils/authFlow'

export { friendlyAuthError }

export interface AuthUser {
  uid: string
  email: string
  displayName: string
  photoURL: string | null
  emailVerified: boolean
  provider: 'google' | 'email'
}

interface AuthState {
  user: AuthUser | null
  /**
   * Last known signed-in user from localStorage, for DISPLAY ONLY while
   * Firebase restores the session after a refresh. Never used for admin,
   * download or sync gates — those wait for the verified `user`.
   * Prevents the "Log in" flash before onAuthStateChanged fires.
   */
  cachedUser: AuthUser | null
  /** A stored session probably exists, so logged-out UI must wait. */
  sessionLikely: boolean
  /** true until Firebase reports the initial auth state */
  loading: boolean
  busy: boolean
  googleBusy: boolean
  /**
   * Deferred init: starts immediately only when a stored session /
   * pending redirect exists; otherwise waits for browser idle so the
   * Firebase SDK stays off the first-load path for guests.
   */
  init: () => void
  /** Start auth right now (auth modal, /admin, maintenance, actions). */
  initNow: () => void
  /** Preload Google Identity Services (login modal open, mobile). */
  prepareGoogleSignIn: () => void
  signInWithGoogle: () => Promise<'popup' | 'redirect'>
  signIn: (email: string, password: string) => Promise<void>
  register: (name: string, email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  /** Email a password-reset link (Firebase hosted reset page). */
  resetPassword: (email: string) => Promise<void>
  /** (Re)send the verification email to the signed-in user. */
  resendVerification: () => Promise<void>
  /** Reload the Firebase user (picks up emailVerified after verifying). */
  refreshUser: () => Promise<void>
  updateDisplayName: (name: string) => Promise<void>
  /**
   * Delete the account + cloud library. Email accounts must pass their
   * current password (Firebase requires a recent login); Google accounts
   * re-authenticate with a popup. Local library on this device is kept.
   */
  deleteAccount: (password?: string) => Promise<void>
}

const toAuthUser = (u: User): AuthUser => ({
  uid: u.uid,
  email: u.email ?? '',
  displayName: u.displayName || u.email?.split('@')[0] || 'Listener',
  photoURL: u.photoURL ?? null,
  emailVerified: u.emailVerified,
  provider: u.providerData[0]?.providerId === 'google.com' ? 'google' : 'email',
})

const CACHED_USER_KEY = 'vibeify-last-user'

function readCachedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY)
    if (!raw) return null
    const u = JSON.parse(raw) as Partial<AuthUser>
    if (typeof u.uid !== 'string' || typeof u.email !== 'string' || !u.uid || !u.email.includes('@'))
      return null
    return {
      uid: cleanText(u.uid, 128),
      email: cleanText(u.email, 254),
      displayName: cleanDisplayName(u.displayName),
      photoURL: safeHttpsUrl(u.photoURL, 500) || null,
      emailVerified: u.emailVerified === true,
      provider: u.provider === 'google' ? 'google' : 'email',
    }
  } catch {
    return null
  }
}

function writeCachedUser(u: AuthUser | null) {
  try {
    if (u) localStorage.setItem(CACHED_USER_KEY, JSON.stringify(u))
    else localStorage.removeItem(CACHED_USER_KEY)
  } catch {
    /* storage blocked — display cache is best-effort */
  }
}

let initialized = false
let initScheduled = false
let sessionCheckPending = false

/** Sync marker: Firebase web persistence / redirect keys in web storage. */
function hasStoredSessionMarker(): boolean {
  try {
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) ?? ''
        if (
          key.startsWith('firebase:authUser:') ||
          key.startsWith('firebase:redirectUser:') ||
          key.startsWith('firebase:pendingRedirect:')
        ) {
          return true
        }
      }
    }
  } catch {
    /* storage blocked — fall through to the idle path */
  }
  return false
}

/**
 * Default Firebase persistence is IndexedDB, so a returning signed-in
 * listener may have no web-storage marker. Peek at the auth database
 * (read-only, no SDK download) so their session restores immediately
 * instead of waiting for idle. Never creates the database: only opens
 * it when databases() says it already exists, so Firebase's own
 * schema upgrade can never be pre-empted by an empty database.
 */
async function hasIndexedDbSession(): Promise<boolean> {
  try {
    if (!('indexedDB' in window) || !indexedDB.databases) return false
    const dbs = await indexedDB.databases()
    if (!dbs.some((d) => d.name === 'firebaseLocalStorageDb')) return false
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 1500)
      const done = (v: boolean) => {
        clearTimeout(timer)
        resolve(v)
      }
      const req = indexedDB.open('firebaseLocalStorageDb')
      req.onerror = () => done(false)
      req.onsuccess = () => {
        const db = req.result
        try {
          if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
            db.close()
            done(false)
            return
          }
          const keys = db
            .transaction('firebaseLocalStorage', 'readonly')
            .objectStore('firebaseLocalStorage')
            .getAllKeys()
          keys.onerror = () => {
            db.close()
            done(false)
          }
          keys.onsuccess = () => {
            const found = keys.result.some(
              (k) => typeof k === 'string' && k.startsWith('firebase:authUser:'),
            )
            db.close()
            done(found)
          }
        } catch {
          db.close()
          done(false)
        }
      }
    })
  } catch {
    return false
  }
}

export const useAuth = create<AuthState>((set, get) => {
  const startAuth = () => {
    if (initialized) return
    initialized = true
    initScheduled = false
    setSyncErrorHandler((message) => useUi.getState().toast(message))
    void (async () => {
      try {
        const [{ auth }, { getRedirectResult, onAuthStateChanged }] =
          await Promise.all([loadFirebase(), import('firebase/auth')])
        // Complete a Google sign-in that fell back to redirect (popup blocked).
        try {
          const result = await getRedirectResult(auth)
          if (result?.user) {
            useUi
              .getState()
              .toast('Welcome to VIBEIFY \u2014 your library now syncs to the cloud')
          }
        } catch (err) {
          console.error('[auth] getRedirectResult failed:', authErrorCode(err), err)
          useUi.getState().toast(friendlyAuthError(err))
        }
        onAuthStateChanged(auth, (fbUser) => {
          if (fbUser) {
            const uid = fbUser.uid
            const authUser = toAuthUser(fbUser)
            writeCachedUser(authUser)
            set({ user: authUser, cachedUser: authUser, sessionLikely: true, loading: false })
            setPresenceIdentity(authUser)
            void recordUserProfile({
              ...authUser,
              provider: authUser.provider,
            })
            // Pull + merge cloud library, then keep it synced on changes.
            // Guard the race: if the user signed out / switched account
            // while pulling, never start sync for the stale uid.
            void pullAndMerge(uid).then(() => {
              if (useAuth.getState().user?.uid === uid) startSync(uid)
            })
          } else {
            stopSync()
            setPresenceIdentity(null)
            writeCachedUser(null)
            set({ user: null, cachedUser: null, sessionLikely: false, loading: false })
          }
        }, () => {
          // Auth listener error: fall back to logged-out, app still works.
          // Cache kept so the next refresh can still avoid the flash.
          set({ user: null, loading: false })
        })
      } catch {
        // Firebase unreachable — app keeps working fully logged out.
        // Allow a later init() retry instead of latching the failure.
        initialized = false
        set({ user: null, loading: false })
      }
    })()
  }

  return {
  user: null,
  cachedUser: readCachedUser(),
  sessionLikely: readCachedUser() !== null || hasStoredSessionMarker(),
  loading: true,
  busy: false,
  googleBusy: false,

  init: () => {
    if (initialized || initScheduled || sessionCheckPending) return
    // Returning listener / redirect return: restore the session now.
    if (hasStoredSessionMarker()) {
      startAuth()
      return
    }
    sessionCheckPending = true
    void hasIndexedDbSession().then((hasSession) => {
      sessionCheckPending = false
      if (initialized || initScheduled) return
      if (hasSession) {
        set({ sessionLikely: true })
        startAuth()
        return
      }
      // Guest: the SDK (auth + database chunks) loads at idle instead
      // of competing with first paint, artwork and song search. Auth
      // state still resolves (loading -> false) once it runs, and any
      // sign-in interaction forces initNow() first.
      initScheduled = true
      scheduleIdle(startAuth, { timeout: 4000, fallbackDelay: 3000 })
    })
  },

  initNow: () => startAuth(),

  /**
   * Google login AND sign-up in one: first time creates the account.
   * Mobile: Google Identity Services credential on this origin
   * (redirect's cross-domain storage is partitioned on phone Chrome
   * and fails with auth/internal-error). Desktop: popup. Redirect is
   * only the last fallback when the browser blocks the popup.
   */
  prepareGoogleSignIn: () => {
    if (!GOOGLE_OAUTH_CLIENT_ID) return
    void import('../services/googleIdentity')
      .then((m) => m.loadGoogleIdentity())
      .catch(() => {})
  },

  signInWithGoogle: async () => {
    get().initNow()
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw Object.assign(new Error('offline'), {
        code: 'auth/network-request-failed',
      })
    }
    set({ googleBusy: true })
    try {
      const strategy = googleSignInStrategy({
        userAgent: navigator.userAgent,
        width: window.innerWidth,
        coarsePointer: window.matchMedia('(pointer: coarse)').matches,
        standalone:
          window.matchMedia('(display-mode: standalone)').matches ||
          (navigator as { standalone?: boolean }).standalone === true,
        hasGisClientId: Boolean(GOOGLE_OAUTH_CLIENT_ID),
      })

      // Mobile: Google Identity Services on this origin, exchanged
      // via signInWithCredential. No cross-domain auth storage, so
      // phone Chrome storage partitioning cannot break it.
      if (strategy === 'gis') {
        try {
          const [{ requestGoogleIdToken }, { auth }, fb] = await Promise.all([
            import('../services/googleIdentity'),
            loadFirebase(),
            import('firebase/auth'),
          ])
          const idToken = await requestGoogleIdToken(GOOGLE_OAUTH_CLIENT_ID)
          await fb.signInWithCredential(
            auth,
            fb.GoogleAuthProvider.credential(idToken),
          )
          return 'popup' as const
        } catch (err) {
          const code = authErrorCode(err)
          console.error('[auth] GIS sign-in failed:', code, err)
          // User dismissed the prompt: respect the choice.
          if (code === 'auth/popup-closed-by-user') throw err
          // Prompt suppressed/unavailable: fall through to popup.
        }
      }

      const [
        { auth },
        { GoogleAuthProvider, signInWithPopup, signInWithRedirect },
      ] = await Promise.all([loadFirebase(), import('firebase/auth')])
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      try {
        await signInWithPopup(auth, provider)
        return 'popup' as const
      } catch (err) {
        console.error('[auth] Google popup failed:', authErrorCode(err), err)
        if (shouldFallbackToRedirect(authErrorCode(err))) {
          await signInWithRedirect(auth, provider)
          return 'redirect' as const
        }
        throw err
      }
    } finally {
      set({ googleBusy: false })
    }
  },
  signIn: async (email, password) => {
    get().initNow()
    set({ busy: true })
    try {
      const [{ auth }, { signInWithEmailAndPassword }] = await Promise.all([
        loadFirebase(),
        import('firebase/auth'),
      ])
      await signInWithEmailAndPassword(auth, email.trim(), password)
    } finally {
      set({ busy: false })
    }
  },

  register: async (name, email, password) => {
    get().initNow()
    set({ busy: true })
    try {
      const [{ auth }, { createUserWithEmailAndPassword, updateProfile }] =
        await Promise.all([loadFirebase(), import('firebase/auth')])
      const cred = await createUserWithEmailAndPassword(
        auth,
        email.trim(),
        password,
      )
      if (name.trim()) {
        try {
          await updateProfile(cred.user, { displayName: cleanDisplayName(name) })
        } catch {
          /* account exists; profile name is cosmetic */
        }
        const named = { ...toAuthUser(cred.user), displayName: cleanDisplayName(name) }
        writeCachedUser(named)
        set({ user: named, cachedUser: named })
      }
      // Verification email so the address can be trusted (admin gate and
      // account recovery rely on it). Failure is non-fatal: the account
      // works and Settings/Account can resend.
      try {
        const { sendEmailVerification } = await import('firebase/auth')
        await sendEmailVerification(cred.user)
      } catch {
        /* resend available from the account panel */
      }
    } finally {
      set({ busy: false })
    }
  },

  logout: async () => {
    get().initNow()
    stopSync()
    try {
      const [{ auth }, { signOut }] = await Promise.all([
        loadFirebase(),
        import('firebase/auth'),
      ])
      await signOut(auth)
      writeCachedUser(null)
      set({ user: null, cachedUser: null, sessionLikely: false, loading: false })
      setPresenceIdentity(null)
    } catch {
      // Even if Firebase is unreachable, clear local auth state.
      writeCachedUser(null)
      set({ user: null, cachedUser: null, sessionLikely: false, loading: false })
      setPresenceIdentity(null)
    }
  },

  resetPassword: async (email) => {
    const clean = email.trim()
    if (!clean) throw Object.assign(new Error('missing email'), { code: 'auth/missing-email' })
    const [{ auth }, { sendPasswordResetEmail }] = await Promise.all([
      loadFirebase(),
      import('firebase/auth'),
    ])
    await sendPasswordResetEmail(auth, clean)
  },

  resendVerification: async () => {
    get().initNow()
    const [{ auth }, { sendEmailVerification }] = await Promise.all([
      loadFirebase(),
      import('firebase/auth'),
    ])
    if (!auth.currentUser) throw new Error('Not signed in')
    await sendEmailVerification(auth.currentUser)
  },

  refreshUser: async () => {
    get().initNow()
    try {
      const [{ auth }] = await Promise.all([loadFirebase()])
      if (!auth.currentUser) return
      await auth.currentUser.reload()
      const fresh = toAuthUser(auth.currentUser)
      writeCachedUser(fresh)
      set({ user: fresh, cachedUser: fresh })
    } catch {
      /* keep current state */
    }
  },

  updateDisplayName: async (name) => {
    get().initNow()
    const clean = cleanDisplayName(name, '')
    if (!clean) return
    const [{ auth }, { updateProfile }] = await Promise.all([
      loadFirebase(),
      import('firebase/auth'),
    ])
    if (!auth.currentUser) throw new Error('Not signed in')
    await updateProfile(auth.currentUser, { displayName: clean })
    set((s) => {
      if (!s.user) return s
      const renamed = { ...s.user, displayName: clean }
      writeCachedUser(renamed)
      return { user: renamed, cachedUser: renamed }
    })
  },

  deleteAccount: async (password) => {
    get().initNow()
    set({ busy: true })
    try {
      const [
        { auth },
        { deleteUser, EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup },
      ] = await Promise.all([loadFirebase(), import('firebase/auth')])
      const fbUser = auth.currentUser
      if (!fbUser) throw new Error('Not signed in')
      const uid = fbUser.uid
      // Re-authenticate first: Firebase only deletes recently-signed-in
      // users, and we must not wipe cloud data if deletion then fails.
      if (fbUser.providerData[0]?.providerId === 'google.com') {
        await reauthenticateWithPopup(fbUser, new GoogleAuthProvider())
      } else {
        if (!password) {
          throw Object.assign(new Error('password required'), { code: 'auth/requires-recent-login' })
        }
        const cred = EmailAuthProvider.credential(fbUser.email ?? '', password)
        await reauthenticateWithCredential(fbUser, cred)
      }
      stopSync()
      // Cloud library + profile first, then the auth account itself.
      // If the RTDB delete fails we still delete the account (orphaned
      // node is keyed by a uid that can never sign in again).
      try {
        await deleteCloudLibrary(uid)
      } catch {
        /* proceed with account deletion */
      }
      await deleteUser(fbUser)
      writeCachedUser(null)
      set({ user: null, cachedUser: null, sessionLikely: false, loading: false })
      setPresenceIdentity(null)
    } finally {
      set({ busy: false })
    }
  },
  }
})
