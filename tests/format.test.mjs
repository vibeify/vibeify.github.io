import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanTitle,
  deriveArtists,
  fmtTime,
  fmtTotal,
  hiResArtwork,
  preferFullLength,
  sanitizeTrack,
  sanitizeTracks,
  slugify,
} from '../src/utils/format.ts'

const track = (id, title, artist, duration = 240) => ({
  id, title, artist, duration, artwork: '',
})

test('fmtTime / fmtTotal: durations render sanely, junk is safe', () => {
  assert.equal(fmtTime(0), '0:00')
  assert.equal(fmtTime(65), '1:05')
  assert.equal(fmtTime(3661), '1:01:01')
  assert.equal(fmtTime(-5), '0:00')
  assert.equal(fmtTime(NaN), '0:00')
  assert.equal(fmtTotal(45), '45s')
  assert.equal(fmtTotal(600), '10m')
  assert.equal(fmtTotal(3900), '1h 5m')
  assert.equal(fmtTotal(0), '')
})

test('cleanTitle strips movie/album suffixes, slugify makes URL-safe ids', () => {
  assert.equal(cleanTitle('Kesariya (From "Brahmastra")'), 'Kesariya')
  assert.equal(slugify('Arijit Singh! Live'), 'arijit-singh-live')
})

test('hiResArtwork rewrites provider size ladders, leaves others alone', () => {
  assert.equal(
    hiResArtwork('https://c.saavncdn.com/123/abc-150x150.jpg', 500),
    'https://c.saavncdn.com/123/abc-500x500.jpg',
  )
  assert.equal(hiResArtwork(undefined), undefined)
})

test('sanitizeTrack: coerces real data, rejects junk rows', () => {
  const ok = sanitizeTrack({ id: 1, title: ' X ', artist: 'Y', duration: '200' })
  assert.equal(ok.id, '1')
  assert.equal(ok.title, 'X')
  assert.equal(ok.duration, 200)
  assert.equal(sanitizeTrack({ title: 'no id' }), null)
  assert.equal(sanitizeTrack(null), null)
  assert.equal(sanitizeTrack('junk'), null)
  assert.equal(sanitizeTracks([track('1', 'A', 'B'), null, 'x']).length, 1)
  assert.deepEqual(sanitizeTracks('not an array'), [])
})

test('deriveArtists credits lead and featured artists separately', () => {
  const artists = deriveArtists([
    track('1', 'A', 'Arijit Singh, Pritam'),
    track('2', 'B', 'Arijit Singh'),
  ])
  const byName = Object.fromEntries(artists.map((a) => [a.name, a.tracks.length]))
  assert.equal(byName['Arijit Singh'], 2)
  assert.equal(byName['Pritam'], 1)
})

test('preferFullLength drops clips when full songs exist', () => {
  const out = preferFullLength(
    [track('1', 'clip', 'x', 30), track('2', 'full', 'x', 240)],
    1,
  )
  assert.deepEqual(out.map((t) => t.id), ['2'])
})
