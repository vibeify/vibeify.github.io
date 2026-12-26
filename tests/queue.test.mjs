import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampSeek, nextQueueIndex, prevQueueIndex } from '../src/utils/queue.ts'

const base = { queueLength: 5, index: 2, shuffle: false, repeat: 'off' }

test('next: sequential advance, stops at end with repeat off', () => {
  assert.equal(nextQueueIndex(base), 3)
  assert.equal(nextQueueIndex({ ...base, index: 4 }), -1)
  assert.equal(nextQueueIndex({ ...base, queueLength: 0, index: 0 }), -1)
  assert.equal(nextQueueIndex({ ...base, queueLength: 1, index: 0 }), -1)
})

test('next: repeat-all wraps, repeat-one never advances', () => {
  assert.equal(nextQueueIndex({ ...base, index: 4, repeat: 'all' }), 0)
  assert.equal(nextQueueIndex({ ...base, repeat: 'one' }), -1)
  assert.equal(nextQueueIndex({ ...base, shuffle: true, repeat: 'one' }), -1)
  // Repeat-all with a single track does not loop onto itself here;
  // the player handles single-track replay separately.
  assert.equal(nextQueueIndex({ queueLength: 1, index: 0, shuffle: false, repeat: 'all' }), -1)
})

test('next: shuffle never picks the current track', () => {
  for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
    const idx = nextQueueIndex({ ...base, shuffle: true, random: () => r })
    assert.notEqual(idx, 2)
    assert.ok(idx >= 0 && idx < 5)
  }
})

test('next: shuffle avoids recently heard songs when possible', () => {
  const queueKeys = ['a', 'b', 'c', 'd', 'e']
  // Current is index 2 ('c'); 'a','b','d' heard recently -> only 'e' left.
  const idx = nextQueueIndex({
    ...base, shuffle: true, queueKeys,
    recentKeys: ['a', 'b', 'd'], random: () => 0,
  })
  assert.equal(idx, 4)
  // Everything else heard: falls back to any other index, still not current.
  const idx2 = nextQueueIndex({
    ...base, shuffle: true, queueKeys,
    recentKeys: ['a', 'b', 'd', 'e'], random: () => 0,
  })
  assert.notEqual(idx2, 2)
  assert.ok(idx2 >= 0 && idx2 < 5)
})

test('prev: steps back and wraps from first to last', () => {
  assert.equal(prevQueueIndex(5, 2), 1)
  assert.equal(prevQueueIndex(5, 0), 4)
  assert.equal(prevQueueIndex(0, 0), -1)
  assert.equal(prevQueueIndex(1, 0), 0)
})

test('clampSeek: clamps into the track, survives junk input', () => {
  assert.equal(clampSeek(30, 240), 30)
  assert.equal(clampSeek(-10, 240), 0)
  assert.equal(clampSeek(999, 240), 239.75)
  assert.equal(clampSeek(30, 0), 30)
  assert.equal(clampSeek(30, NaN), 30)
  assert.equal(clampSeek(NaN, 240), 0)
  assert.equal(clampSeek(Infinity, 240), 0)
})
