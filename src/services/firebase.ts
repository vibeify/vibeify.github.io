import type { FirebaseApp } from 'firebase/app'
import type { Auth } from 'firebase/auth'
import type { Database } from 'firebase/database'

/**
 * VIBEIFY Firebase (project: vibeify-musix).
 *
 * The web apiKey below is Firebase *client* configuration — it identifies
 * the project to Google's servers and is safe to ship in a frontend bundle.
 * Real protection comes from Firebase Auth + Realtime Database security
 * rules (see README "Firebase" section), not from hiding this config.
 *
 * Every value can be overridden at build time with VITE_FIREBASE_* env
 * vars (see .env.example).
 *
 * No Analytics/tracking SDK is loaded — presence/stats in admin.ts
 * are the only usage signals, and they carry no guest identity.
 *
 * The SDK is loaded lazily (dynamic import) so it stays out of the main
 * bundle — playback/search never wait on Firebase.
 */
const env = import.meta.env

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyAMMjgDRFFz3v2kPNR_5jX8ccpSYYWKPAE',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'vibeify-musix.firebaseapp.com',
  databaseURL:
    env.VITE_FIREBASE_DATABASE_URL ||
    'https://vibeify-musix-default-rtdb.firebaseio.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'vibeify-musix',
  storageBucket:
    env.VITE_FIREBASE_STORAGE_BUCKET || 'vibeify-musix.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '133971192757',
  appId:
    env.VITE_FIREBASE_APP_ID || '1:133971192757:web:872f1ad19c37984f7107fc',
}

/**
 * OAuth Web client ID for Google Identity Services (mobile sign-in).
 * Public client configuration, like the apiKey above. Get it from
 * Firebase Console → Authentication → Sign-in method → Google →
 * Web SDK configuration → Web client ID, and set it here or via
 * VITE_GOOGLE_OAUTH_CLIENT_ID. Empty = GIS disabled, popup fallback.
 */
export const GOOGLE_OAUTH_CLIENT_ID: string =
  env.VITE_GOOGLE_OAUTH_CLIENT_ID ||
  '133971192757-kr5ag855qp6k880d2m9gg05na4fgioi8.apps.googleusercontent.com'

/** RTDB base URL — used for the public-read `config` REST fetch. */
export const DATABASE_URL = firebaseConfig.databaseURL

export interface FirebaseServices {
  app: FirebaseApp
  auth: Auth
  db: Database
}

let servicesPromise: Promise<FirebaseServices> | null = null

export function loadFirebase(): Promise<FirebaseServices> {
  if (!servicesPromise) {
    servicesPromise = (async () => {
      const [{ initializeApp }, { getAuth }, { getDatabase }] =
        await Promise.all([
          import('firebase/app'),
          import('firebase/auth'),
          import('firebase/database'),
        ])
      const app = initializeApp(firebaseConfig)
      return { app, auth: getAuth(app), db: getDatabase(app) }
    })().catch((err) => {
      // Don't cache a rejected promise forever: a transient chunk/network
      // failure must be retryable on the next login attempt.
      servicesPromise = null
      throw err
    })
  }
  return servicesPromise
}
