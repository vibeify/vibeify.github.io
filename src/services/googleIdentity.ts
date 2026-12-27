/**
 * Google Identity Services (GIS) credential flow for mobile.
 *
 * Why: Firebase signInWithRedirect completes on the cross-domain
 * authDomain (vibeify-musix.firebaseapp.com). Modern phone Chrome
 * partitions that origin's storage, so getRedirectResult on return
 * fails with auth/internal-error — the exact toast Krishna saw.
 * GIS runs on vibeify.github.io itself: Google returns an ID token
 * to this page, and Firebase signInWithCredential exchanges it.
 * No cross-domain storage is involved.
 *
 * Needs the OAuth *Web* client ID of the Firebase project
 * (Firebase Console → Authentication → Sign-in method → Google →
 * Web SDK configuration → Web client ID). It is public client
 * configuration, like the Firebase apiKey. Until it is set via
 * VITE_GOOGLE_OAUTH_CLIENT_ID (or the constant in firebase.ts),
 * callers fall back to popup → redirect.
 */

interface GisCredentialResponse {
  credential?: string
}

interface GisPromptMoment {
  isNotDisplayed: () => boolean
  isSkippedMoment: () => boolean
  isDismissedMoment: () => boolean
  getNotDisplayedReason?: () => string
  getSkippedReason?: () => string
  getDismissedReason?: () => string
}

interface GisId {
  initialize: (config: Record<string, unknown>) => void
  prompt: (listener?: (moment: GisPromptMoment) => void) => void
  cancel: () => void
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GisId } }
  }
}

let scriptPromise: Promise<GisId> | null = null
let pending: {
  resolve: (idToken: string) => void
  reject: (err: Error & { code: string }) => void
  timer: ReturnType<typeof setTimeout>
} | null = null

function gisError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

/** Load the GIS script once. Call when the login modal opens so the
 *  click itself stays inside the user-gesture window. */
export function loadGoogleIdentity(): Promise<GisId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id)
  if (!scriptPromise) {
    scriptPromise = new Promise<GisId>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.defer = true
      script.onload = () => {
        const id = window.google?.accounts?.id
        if (id) resolve(id)
        else reject(gisError('auth/gis-unavailable', 'Google sign-in script did not initialise.'))
      }
      script.onerror = () =>
        reject(gisError('auth/network-request-failed', 'Google sign-in script failed to load.'))
      document.head.appendChild(script)
    }).catch((err) => {
      scriptPromise = null
      throw err
    })
  }
  return scriptPromise
}

function settle(err: (Error & { code: string }) | null, idToken?: string) {
  if (!pending) return
  const { resolve, reject, timer } = pending
  pending = null
  clearTimeout(timer)
  if (err) reject(err)
  else resolve(idToken as string)
}

/**
 * Show the GIS account prompt and resolve with the Google ID token.
 * Rejects with a coded error the caller can fall back on:
 *  auth/gis-not-displayed — prompt suppressed (cooldown/FedCM off)
 *  auth/popup-closed-by-user — user dismissed it (respect the choice)
 */
export async function requestGoogleIdToken(clientId: string): Promise<string> {
  const id = await loadGoogleIdentity()
  if (pending) settle(gisError('auth/cancelled-popup-request', 'Superseded.'))
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => settle(gisError('auth/gis-not-displayed', 'Google prompt timed out.')),
      60_000,
    )
    pending = { resolve, reject, timer }
    id.initialize({
      client_id: clientId,
      callback: (response: GisCredentialResponse) => {
        if (response.credential) settle(null, response.credential)
        else settle(gisError('auth/gis-not-displayed', 'Google returned no credential.'))
      },
      auto_select: false,
      cancel_on_tap_outside: true,
      // FedCM is the supported prompt path in current Chrome.
      use_fedcm_for_prompt: true,
    })
    id.prompt((moment) => {
      if (moment.isNotDisplayed() || moment.isSkippedMoment()) {
        console.warn(
          '[auth] GIS prompt not shown:',
          moment.getNotDisplayedReason?.() ?? moment.getSkippedReason?.() ?? 'unknown',
        )
        settle(gisError('auth/gis-not-displayed', 'Google prompt was not displayed.'))
      } else if (moment.isDismissedMoment()) {
        const reason = moment.getDismissedReason?.()
        // credential_returned is success — the callback settles it.
        if (reason !== 'credential_returned') {
          settle(gisError('auth/popup-closed-by-user', 'Google prompt dismissed.'))
        }
      }
    })
  })
}
