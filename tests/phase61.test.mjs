import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  artworkKey,
  backfillArtwork,
  countLabel,
  deriveArtists,
  leadArtist,
  primaryArtist,
  sortByFreshness,
  splitArtists,
  uniqueArtworkTracks,
} from '../src/utils/format.ts'
import { dedupeLyricLines, parseSynced } from '../src/services/lyrics.ts'

const track = (id, title, artist, extra = {}) => ({
  id, title, artist, duration: 240, artwork: '', ...extra,
})

test('countLabel: 1 song, never 1 songs', () => {
  assert.equal(countLabel(1, 'song'), '1 song')
  assert.equal(countLabel(0, 'song'), '0 songs')
  assert.equal(countLabel(12, 'song'), '12 songs')
  assert.equal(countLabel(1, 'popular track'), '1 popular track')
  assert.equal(countLabel(178, 'popular track'), '178 popular tracks')
})

test('splitArtists: composite credits split into solo artists', () => {
  assert.deepEqual(splitArtists('Pritam & Arijit Singh'), ['Pritam', 'Arijit Singh'])
  assert.deepEqual(splitArtists('Atif Aslam & Pritam'), ['Atif Aslam', 'Pritam'])
  assert.deepEqual(splitArtists('Arijit Singh, Shilpa Rao'), ['Arijit Singh', 'Shilpa Rao'])
  assert.deepEqual(splitArtists('Ed Sheeran feat. Camila Cabello'), ['Ed Sheeran', 'Camila Cabello'])
  assert.deepEqual(splitArtists('Simon & Garfunkel'), ['Simon & Garfunkel'])
  assert.equal(primaryArtist('Pritam & Arijit Singh'), 'Pritam')
  assert.equal(
    leadArtist(track('1', 'Kesariya', 'Pritam & Arijit Singh', { primaryArtist: 'Pritam & Arijit Singh' })),
    'Pritam',
  )
})

test('deriveArtists: no composite pseudo-artists, solo artists merge', () => {
  const artists = deriveArtists([
    track('1', 'Kesariya', 'Pritam & Arijit Singh'),
    track('2', 'Tum Hi Ho', 'Arijit Singh'),
    track('3', 'Gerua', 'Pritam, Arijit Singh'),
  ])
  const names = artists.map((a) => a.name)
  assert.ok(!names.some((n) => n.includes('&')), names.join(', '))
  assert.equal(artists.find((a) => a.name === 'Arijit Singh')?.tracks.length, 3)
  assert.equal(artists.find((a) => a.name === 'Pritam')?.tracks.length, 2)
})

test('lyrics dedupe: same line + same timestamp once, genuine repeat kept', () => {
  const lines = parseSynced(
    '[00:01.00]First line\n[00:01.00]First line\n[00:05.00]Second line\n[00:09.00]First line\n',
  )
  assert.deepEqual(lines.map((l) => l.text), ['First line', 'Second line', 'First line'])
  assert.equal(
    dedupeLyricLines([
      { time: 1, text: 'A' }, { time: 1, text: 'a' }, { time: 2, text: 'A' },
    ]).length,
    2,
  )
})

test('artworkKey: size variants of one cover share an identity', () => {
  assert.equal(
    artworkKey('https://c.saavncdn.com/123/abc-150x150.jpg'),
    artworkKey('https://c.saavncdn.com/123/abc-500x500.jpg'),
  )
  assert.equal(
    artworkKey('https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg'),
    artworkKey('https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg'),
  )
  assert.notEqual(
    artworkKey('https://c.saavncdn.com/123/abc-150x150.jpg'),
    artworkKey('https://c.saavncdn.com/999/xyz-150x150.jpg'),
  )
})

test('uniqueArtworkTracks: shared cover swaps to album cover or placeholder', () => {
  const shared = 'https://c.saavncdn.com/1/same-500x500.jpg'
  const out = uniqueArtworkTracks([
    track('1', 'Ilahi', 'Arijit Singh', { artwork: shared }),
    track('2', 'Jaiye Sajana', 'Satinder Sartaaj', {
      artwork: 'https://c.saavncdn.com/1/same-150x150.jpg',
      albumArtwork: 'https://c.saavncdn.com/2/own-500x500.jpg',
    }),
    track('3', 'Other', 'Someone', { artwork: shared }),
  ])
  assert.equal(out[0].artwork, shared)
  assert.equal(out[1].artwork, 'https://c.saavncdn.com/2/own-500x500.jpg')
  assert.equal(out[2].artwork, '')
})

test('backfillArtwork: missing history cover filled from local pool only', () => {
  const out = backfillArtwork(
    [track('h1', 'Tum Hi Ho', 'Arijit Singh'), track('h2', 'Unknown Song', 'Nobody')],
    [[track('l1', 'Tum Hi Ho', 'Arijit Singh', { artwork: 'https://img.example/t.jpg' })]],
  )
  assert.equal(out[0].artwork, 'https://img.example/t.jpg')
  assert.equal(out[1].artwork, '')
})

test('sortByFreshness: recent first, unknown next, known-old last', () => {
  const out = sortByFreshness(
    [
      track('old', 'Old Hit', 'A', { releaseYear: 2013 }),
      track('unknown', 'Mystery', 'B'),
      track('new', 'Fresh', 'C', { releaseYear: 2026 }),
      track('last', 'Last Year', 'D', { releaseYear: 2025 }),
    ],
    2026,
  )
  assert.deepEqual(out.map((t) => t.id), ['new', 'last', 'unknown', 'old'])
})
