import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  friendlyAuthError, googleSignInStrategy, shouldFallbackToRedirect,
} from '../src/utils/authFlow.ts'

const env = (over) => ({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140', width: 1440, coarsePointer: false, standalone: false, ...over })

test('mobile uses GIS credential when client id set, else popup; desktop popup', () => {
  const mobile = { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile', hasGisClientId: true }
  assert.equal(googleSignInStrategy(env(mobile)), 'gis')
  assert.equal(googleSignInStrategy(env({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', hasGisClientId: true })), 'gis')
  assert.equal(googleSignInStrategy(env({ standalone: true, hasGisClientId: true })), 'gis')
  assert.equal(googleSignInStrategy(env({ coarsePointer: true, width: 390, hasGisClientId: true })), 'gis')
  // No client ID yet: popup first (redirect storage is partitioned).
  assert.equal(googleSignInStrategy(env({ ...mobile, hasGisClientId: false })), 'popup')
  assert.equal(googleSignInStrategy(env({ hasGisClientId: true })), 'popup')
  assert.equal(googleSignInStrategy(env({ coarsePointer: true, width: 1280, hasGisClientId: true })), 'popup')
})

test('browser-blocked popup failures fall back, user cancel does not', () => {
  for (const c of ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported', 'auth/internal-error'])
    assert.equal(shouldFallbackToRedirect(c), true, c)
  for (const c of ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/network-request-failed', 'auth/unauthorized-domain'])
    assert.equal(shouldFallbackToRedirect(c), false, c)
})

test('google errors map to specific actionable messages, not generic', () => {
  const msg = (code) => friendlyAuthError({ code })
  assert.match(msg('auth/network-request-failed'), /No connection/)
  assert.match(msg('auth/unauthorized-domain'), /not authorised for this web address/)
  assert.match(msg('auth/internal-error'), /blocked the Google sign-in storage/)
  assert.match(msg('auth/gis-not-displayed'), /could not open here/)
  assert.match(msg('auth/google-setup-incomplete'), /setup is incomplete/)
  assert.match(msg('auth/web-storage-unsupported'), /blocking site storage/)
  assert.match(msg('auth/operation-not-supported-in-this-environment'), /Open VIBEIFY in Chrome/)
  assert.match(msg('auth/popup-closed-by-user'), /cancelled/)
  assert.equal(msg('auth/unknown-xyz'), 'Something went wrong. Please try again.')
})
