/**
 * Pure Google sign-in flow decisions + Firebase error mapping.
 * Kept dependency-free so the rules are unit-testable without Firebase.
 *
 * Why mobile goes redirect-first: signInWithPopup on phone Chrome opens
 * a cross-origin auth window that mobile browsers frequently block,
 * partition storage for, or close when the app switches — surfacing as
 * popup-closed / internal errors with no way forward. Redirect is the
 * flow Firebase documents for mobile; getRedirectResult on return
 * completes it (handled in store/auth init).
 */

export interface GoogleFlowEnv {
  userAgent: string
  /** CSS viewport width in px. */
  width: number
  /** matchMedia('(pointer: coarse)') */
  coarsePointer: boolean
  /** Installed PWA (display-mode: standalone) — popups cannot open. */
  standalone: boolean
}

export function googleSignInStrategy(env: GoogleFlowEnv): 'popup' | 'redirect' {
  if (env.standalone) return 'redirect'
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(env.userAgent)) return 'redirect'
  if (env.coarsePointer && env.width <= 820) return 'redirect'
  return 'popup'
}

/**
 * Popup failures where redirecting in the same tab can still succeed.
 * Deliberately excludes popup-closed-by-user / cancelled-popup-request:
 * the user chose to stop, auto-redirecting would hijack that choice.
 */
const REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
  'auth/internal-error',
])

export function shouldFallbackToRedirect(code: string): boolean {
  return REDIRECT_FALLBACK_CODES.has(code)
}

export function authErrorCode(err: unknown): string {
  return (err as { code?: string })?.code ?? ''
}

/** Turn Firebase auth error codes into messages a human can act on. */
export function friendlyAuthError(err: unknown): string {
  const code = authErrorCode(err)
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not available yet. Please try another way to log in.'
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled \u2014 the popup was closed before finishing.'
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled. Please try again.'
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google popup. Allow popups for this site and try again.'
    case 'auth/operation-not-supported-in-this-environment':
      return 'Google sign-in cannot open in this browser view. Open VIBEIFY in Chrome and try again.'
    case 'auth/web-storage-unsupported':
      return 'Your browser is blocking site storage, which sign-in needs. Allow cookies/site data for this site and try again.'
    case 'auth/internal-error':
      return 'Google sign-in hit a browser error. Check your connection and try again.'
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
      return 'No connection \u2014 check your internet (airplane mode / data) and try again.'
    case 'auth/unauthorized-domain':
      return 'Google sign-in is not authorised for this web address yet. Please tell the site owner.'
    case 'auth/auth-domain-config-required':
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
      return 'Sign-in is misconfigured on this site. Please tell the site owner.'
    case 'auth/requires-recent-login':
      return 'For security, log in again and then retry.'
    case 'auth/missing-email':
      return 'Enter your email address first.'
    case 'auth/invalid-action-code':
    case 'auth/expired-action-code':
      return 'That link has expired. Request a new one.'
    case 'auth/user-mismatch':
      return 'That is a different account. Use the account you are signed in with.'
    default:
      return 'Something went wrong. Please try again.'
  }
}
