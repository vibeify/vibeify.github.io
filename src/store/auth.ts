import type { User } from 'firebase/auth'
import { create } from 'zustand'
import { loadFirebase } from '../services/firebase'
import { pullAndMerge, setSyncErrorHandler, startSync, stopSync } from '../services/sync'
import { recordUserProfile, setPresenceIdentity } from '../services/admin'
import { useUi } from './ui'

export interface AuthUser {
  uid: string
  email: string
  displayName: string
  photoURL: string | null
  emailVerified: boolean
}

interface AuthState {
  user: AuthUser | null
  /** true until Firebase reports the initial auth state */
  loading: boolean
  busy: boolean
  googleBusy: boolean
  init: () => void
  signInWithGoogle: () => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  register: (name: string, email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const toAuthUser = (u: User): AuthUser => ({
  uid: u.uid,
  email: u.email ?? '',
  displayName: u.displayName || u.email?.split('@')[0] || 'Listener',
  photoURL: u.photoURL ?? null,
  emailVerified: u.emailVerified,
})

/** Turn Firebase auth error codes into messages a human can act on. */
export function friendlyAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? ''
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not available yet. Please try another way to log in.'
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled \u2014 the popup was closed before finishing.'
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled. Please try again.'
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google popup. Allow popups for this site, or try again \u2014 we will redirect you instead.'
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Log in with email/password instead.'
    case 'auth/credential-already-in-use':
      return 'This Google account is already linked to another VIBEIFY account.'
    case 'auth/user-disabled':
      return 'This account has been disabled.'
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email or password is incorrect.'
    case 'auth/email-already-in-use':
      return 'An account with this email already exists \u2014 try logging in.'
    case 'auth/weak-password':
      return 'Password is too weak \u2014 use at least 6 characters.'
    case 'auth/invalid-email':
      return 'That email address does not look valid.'
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a bit and try again.'
    case 'auth/network-request-failed':
      return 'Network error \u2014 check your connection and try again.'
    case 'auth/unauthorized-domain':
      return 'Sign-in is not available on this site yet. Please try again later.'
    default:
      return 'Something went wrong. Please try again.'
  }
}

let initialized = false

export const useAuth = create<AuthState>((set) => ({
  user: null,
  loading: true,
  busy: false,
  googleBusy: false,

  init: () => {
    if (initialized) return
    initialized = true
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
          useUi.getState().toast(friendlyAuthError(err))
        }
        onAuthStateChanged(auth, (fbUser) => {
          if (fbUser) {
            const uid = fbUser.uid
            const authUser = toAuthUser(fbUser)
            set({ user: authUser, loading: false })
            setPresenceIdentity(authUser)
            void recordUserProfile({
              ...authUser,
              provider:
                fbUser.providerData[0]?.providerId === 'google.com'
                  ? 'google'
                  : 'email',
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
            set({ user: null, loading: false })
          }
        }, () => {
          // Auth listener error: fall back to logged-out, app still works.
          set({ user: null, loading: false })
        })
      } catch {
        // Firebase unreachable — app keeps working fully logged out.
        // Allow a later init() retry instead of latching the failure.
        initialized = false
        set({ user: null, loading: false })
      }
    })()
  },

  /**
   * Google login AND sign-up in one: first time creates the account.
   * Popup first; if the browser blocks it, fall back to redirect
   * (completed by getRedirectResult in init on return).
   */
  signInWithGoogle: async () => {
    set({ googleBusy: true })
    try {
      const [
        { auth },
        { GoogleAuthProvider, signInWithPopup, signInWithRedirect },
      ] = await Promise.all([loadFirebase(), import('firebase/auth')])
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      try {
        await signInWithPopup(auth, provider)
      } catch (err) {
        const code = (err as { code?: string })?.code ?? ''
        if (code === 'auth/popup-blocked') {
          await signInWithRedirect(auth, provider)
          return
        }
        throw err
      }
    } finally {
      set({ googleBusy: false })
    }
  },

  signIn: async (email, password) => {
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
          await updateProfile(cred.user, { displayName: name.trim().slice(0, 60) })
        } catch {
          /* account exists; profile name is cosmetic */
        }
        set({
          user: { ...toAuthUser(cred.user), displayName: name.trim().slice(0, 60) },
        })
      }
    } finally {
      set({ busy: false })
    }
  },

  logout: async () => {
    stopSync()
    try {
      const [{ auth }, { signOut }] = await Promise.all([
        loadFirebase(),
        import('firebase/auth'),
      ])
      await signOut(auth)
    } catch {
      // Even if Firebase is unreachable, clear local auth state.
      set({ user: null, loading: false })
      setPresenceIdentity(null)
    }
  },
}))
