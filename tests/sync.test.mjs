import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mergePlaylists,
  pickCollection,
  syncRetryDelayMs,
  unionTracks,
} from '../src/utils/syncMerge.ts'

const track = (id, title, artist = 'Arijit Singh') => ({
  id, title, artist, duration: 240, artwork: '',
})
const union = (a, b) => [...a, ...b.filter((x) => !a.includes(x))]

test('pickCollection: newer side wins whole (deletion propagates)', () => {
  // Local deleted everything at t=200; remote still has data from t=100.
  assert.deepEqual(pickCollection([], ['x'], 200, 100, union), [])
  // Remote newer: remote wins.
  assert.deepEqual(pickCollection(['x'], ['y'], 100, 200, union), ['y'])
  // Local newer: local wins.
  assert.deepEqual(pickCollection(['x'], ['y'], 200, 100, union), ['x'])
})

test('pickCollection: legacy both-zero union never loses either side', () => {
  assert.deepEqual(pickCollection([], ['remote'], 0, 0, union), ['remote'])
  assert.deepEqual(pickCollection(['local'], [], 0, 0, union), ['local'])
  assert.deepEqual(pickCollection(['a'], ['b'], 0, 0, union), ['a', 'b'])
})

test('pickCollection: stamped deletion beats a legacy side', () => {
  // Local deliberately emptied (stamp > 0), remote is legacy (0).
  assert.deepEqual(pickCollection([], ['old'], 500, 0, union), [])
  // Remote deliberately emptied, local legacy.
  assert.deepEqual(pickCollection(['old'], [], 0, 500, union), [])
})

test('pickCollection: same stamp unions instead of dropping a side', () => {
  assert.deepEqual(pickCollection(['a'], ['b'], 100, 100, union), ['a', 'b'])
})

test('unionTracks: same song from two catalogs appears once', () => {
  const out = unionTracks(
    [track('1', 'Tum Hi Ho')],
    [track('2', 'Tum Hi Ho (From "Aashiqui 2")', 'Mithoon'), track('3', 'Ilahi')],
  )
  assert.deepEqual(out.map((t) => t.id), ['1', '3'])
})

test('mergePlaylists: same playlist merges tracks, new playlist is kept', () => {
  const local = [{
    id: 'p1', name: 'Mine', description: '', createdAt: 1,
    tracks: [track('1', 'Tum Hi Ho')],
  }]
  const remote = [
    {
      id: 'p1', name: 'Mine', description: 'from phone', createdAt: 1,
      tracks: [track('2', 'Tum Hi Ho (From "Aashiqui 2")', 'Mithoon'), track('3', 'Ilahi')],
    },
    { id: 'p2', name: 'Phone only', description: '', createdAt: 2, tracks: [] },
  ]
  const out = mergePlaylists(local, remote)
  assert.equal(out.length, 2)
  assert.deepEqual(out[0].tracks.map((t) => t.id), ['1', '3'])
  assert.equal(out[0].description, 'from phone')
  assert.equal(out[1].id, 'p2')
  // Local input is not mutated.
  assert.equal(local[0].tracks.length, 1)
})

test('syncRetryDelayMs: bounded exponential backoff', () => {
  assert.equal(syncRetryDelayMs(0), 5000)
  assert.equal(syncRetryDelayMs(1), 15000)
  assert.equal(syncRetryDelayMs(2), 45000)
  assert.equal(syncRetryDelayMs(10), 120000)
  assert.equal(syncRetryDelayMs(-3), 5000)
})
