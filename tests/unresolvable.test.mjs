import { test } from 'node:test'
import assert from 'node:assert/strict'

// localStorage mock BEFORE importing format.ts (registry loads lazily,
// but keep the order honest).
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}
const {
  markUnresolvable, isUnresolvableTrack, hideUnplayable, hidePreviewOnly,
  clearUnresolvableTrack, clearUnresolvable, sanitizeTracks, UNRESOLVABLE_TTL_MS,
} = await import('../src/utils/format.ts')

const track = (over) => ({ id: 'x', title: 'Song', artist: 'Artist', duration: 240, artwork: '', ...over })
const rahat = (title, over = {}) =>
  track({ id: `ext2.${title}`, title, artist: 'Rahat Fateh Ali Khan', source: 'itunes', ...over })

test('failed resolve hides the song and its title+artist variants everywhere listings filter', () => {
  clearUnresolvable()
  const dead = rahat('Mann Ki Lagan')
  const variant = rahat('Mann Ki Lagan (From "Paap")', { id: 'ext2.other', artist: 'Rahat Fateh Ali Khan, Shreya Ghoshal' })
  const sameTitleOtherArtist = track({ id: 'y', title: 'Mann Ki Lagan', artist: 'Someone Else', source: 'itunes' })
  const playable = rahat('Tere Bin')
  markUnresolvable(dead)
  assert.equal(isUnresolvableTrack(dead), true)
  assert.equal(isUnresolvableTrack(variant), true)
  assert.equal(isUnresolvableTrack(sameTitleOtherArtist), false)
  assert.equal(isUnresolvableTrack(playable), false)
  // Home/search/artist/album/mixes/queue all filter via hideUnplayable.
  assert.deepEqual(
    hideUnplayable([dead, variant, sameTitleOtherArtist, playable]).map((t) => t.id),
    ['y', playable.id],
  )
  // Persisted hashed, never plain title/artist.
  const raw = [...store.values()].join(' ')
  assert.ok(!/Mann Ki Lagan|Rahat/.test(raw))
})

test('stored library/sync lists are not deleted by an availability verdict', () => {
  clearUnresolvable()
  const dead = rahat('Zaroori Tha')
  markUnresolvable(dead)
  // sanitizeTracks (library/playlists/sync) hides preview-only only.
  assert.deepEqual(sanitizeTracks([dead]).map((t) => t.id), [dead.id])
  assert.deepEqual(hidePreviewOnly([dead]).map((t) => t.id), [dead.id])
  assert.deepEqual(hideUnplayable([dead]), [])
})

test('verdict expires after 30 days and a successful play heals it early', () => {
  clearUnresolvable()
  const dead = rahat('Sanu Ek Pal Chain')
  const t0 = Date.now()
  markUnresolvable(dead, t0 - UNRESOLVABLE_TTL_MS - 1000)
  assert.equal(isUnresolvableTrack(dead, t0), false)
  markUnresolvable(dead, t0)
  assert.equal(isUnresolvableTrack(dead, t0 + 1000), true)
  clearUnresolvableTrack(dead)
  assert.equal(isUnresolvableTrack(dead, t0 + 1000), false)
})

test('playable tracks are unaffected and clear-cache resets the registry', () => {
  clearUnresolvable()
  const a = rahat('Tere Bin')
  const b = rahat('Afreen Afreen')
  markUnresolvable(rahat('Sanu Ek Pal Chain'))
  assert.deepEqual(hideUnplayable([a, b]).map((t) => t.title), ['Tere Bin', 'Afreen Afreen'])
  clearUnresolvable()
  assert.equal(isUnresolvableTrack(rahat('Sanu Ek Pal Chain')), false)
})

test('verified-absent recordings are hidden for a brand-new visitor, no click needed', () => {
  clearUnresolvable()
  const verifiedAt = Date.UTC(2026, 11, 27)
  for (const title of [
    'Mann Ki Lagan', 'Tere Mast Mast Do Nain', 'Sanson Ki Mala',
    'Habibi', 'Dil To Bachcha Hai', 'Zaroori Tha', 'Dekhte Dekhte',
  ]) {
    assert.equal(isUnresolvableTrack(rahat(title), verifiedAt + 1000), true, title)
    // Seed expires 30 days after verification so a returning
    // recording heals back on its own.
    assert.equal(
      isUnresolvableTrack(rahat(title), verifiedAt + UNRESOLVABLE_TTL_MS + 1000),
      false, title,
    )
  }
  // Same title by another artist and playable Rahat songs stay.
  assert.equal(isUnresolvableTrack(
    track({ title: 'Habibi', artist: 'Someone Else' }), verifiedAt + 1000,
  ), false)
  assert.equal(isUnresolvableTrack(rahat('Tere Bin'), verifiedAt + 1000), false)
  // Clear-cache does not resurrect seeded songs...
  clearUnresolvable()
  assert.equal(isUnresolvableTrack(rahat('Habibi'), verifiedAt + 1000), true)
  // ...but a successful play heals the seed on this device.
  clearUnresolvableTrack(rahat('Habibi'))
  assert.equal(isUnresolvableTrack(rahat('Habibi'), verifiedAt + 1000), false)
})
