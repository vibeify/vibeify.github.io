import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shouldRefreshSnapshot, tasteSignalsChanged } from '../src/utils/stableInputs.ts'
import { buildTasteProfile } from '../src/services/recommend.ts'

const base = {
  liked: [], followedArtists: [], playlists: [], savedAlbums: [],
  notInterested: [], tasteArtists: [], personalized: true,
}

test('play-driven writes never count as taste signal changes', () => {
  // Playing a song only replaces recent/totalPlays/stats, none of
  // which are taste-signal inputs: identity-equal signals = no rebuild.
  assert.equal(tasteSignalsChanged(base, { ...base }), false)
  assert.equal(tasteSignalsChanged(null, base), true)
})

test('deliberate taste signals do trigger a rebuild', () => {
  assert.equal(tasteSignalsChanged(base, { ...base, liked: [{}] }), true)
  assert.equal(tasteSignalsChanged(base, { ...base, personalized: false }), true)
  assert.equal(tasteSignalsChanged(base, { ...base, tasteArtists: ['Pritam'] }), true)
})

test('home snapshot refreshes only on account change, not on play', () => {
  assert.equal(shouldRefreshSnapshot(null, null), false)
  assert.equal(shouldRefreshSnapshot('uid1', 'uid1'), false)
  assert.equal(shouldRefreshSnapshot(null, 'uid1'), true)
  assert.equal(shouldRefreshSnapshot('uid1', null), true)
})

test('root cause: recent change alone moves the reco fingerprint', () => {
  // This is why subscribing the profile to `recent` refetched and
  // shuffled Home on every play; the hook now reads recent fresh
  // only when a deliberate signal rebuilds the profile.
  const track = { id: 't1', title: 'Kesariya', artist: 'Pritam, Arijit Singh', duration: 268, artwork: '' }
  const empty = buildTasteProfile({ liked: [], recent: [], followedArtists: [], playlists: [], savedAlbums: [], searchHistory: [], notInterested: [], artistStats: [], trackPlays: {}, trackStats: {} })
  const afterPlay = buildTasteProfile({ liked: [], recent: [track], followedArtists: [], playlists: [], savedAlbums: [], searchHistory: [], notInterested: [], artistStats: [], trackPlays: {}, trackStats: {} })
  assert.notEqual(empty.fingerprint, afterPlay.fingerprint)
})

import { createDeferredRefresher, tasteRefreshDelayMs } from '../src/utils/stableInputs.ts'

test('like never rebuilds recommendations synchronously; burst coalesces to one', async () => {
  assert.ok(tasteRefreshDelayMs({ liked: true }) >= 4000)
  assert.equal(tasteRefreshDelayMs({}), 0)
  let runs = 0
  const r = createDeferredRefresher({ run: () => { runs++ } })
  for (let i = 0; i < 20; i++) r.schedule(30)
  assert.equal(runs, 0, 'no synchronous rebuild on like')
  await new Promise((res) => setTimeout(res, 90))
  assert.equal(runs, 1, '20 likes = exactly one deferred rebuild')
})

test('sooner deadline wins: like does not postpone a hide refresh', async () => {
  let runs = 0
  const r = createDeferredRefresher({ run: () => { runs++ } })
  r.schedule(30)
  r.schedule(5000)
  await new Promise((res) => setTimeout(res, 90))
  assert.equal(runs, 1)
  r.cancel()
})
