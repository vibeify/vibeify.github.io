import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { failureAdvancesQueue, shouldAdvanceOnEnded } from '../src/utils/stableInputs.ts'

test('error/unavailable never advances queue', () => {
  assert.equal(failureAdvancesQueue(), false)
  const player = readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8')
  assert.ok(!player.includes('skipping to next'))
})

test('ended advances once at genuine end only', () => {
  const base = { guardKey: 'a:src', lastGuardKey: '', duration: 200, currentTime: 199.5, loadInFlight: false, transitioning: false }
  assert.equal(shouldAdvanceOnEnded(base), true)
  assert.equal(shouldAdvanceOnEnded({ ...base, lastGuardKey: 'a:src' }), false)
  assert.equal(shouldAdvanceOnEnded({ ...base, currentTime: 100 }), false)
  assert.equal(shouldAdvanceOnEnded({ ...base, loadInFlight: true }), false)
})

test('play does not trigger row recompute / bundle swap mid-view', () => {
  const reco = readFileSync(new URL('../src/hooks/useRecommendations.ts', import.meta.url), 'utf8')
  assert.ok(!reco.includes('createDeferredRefresher'))
  assert.ok(!reco.includes('useLibrary.subscribe'))
  const unplayable = readFileSync(new URL('../src/hooks/useUnplayable.ts', import.meta.url), 'utf8')
  assert.ok(!unplayable.includes('addEventListener'))
  const player = readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8')
  assert.ok(player.includes('deferAfterPlay(track)'))
})
