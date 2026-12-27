import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  hidePreviewOnly, isPreviewOnlyTrack, isPreviewStream,
  pickBestMatch, sanitizeTracks, streamResolveQueries,
} from '../src/utils/format.ts'
import { mapItunesResult, mapDeezer } from '../src/services/api/catalog.ts'

const track = (over) => ({ id: 'x', title: 'Song', artist: 'Artist', duration: 240, artwork: '', ...over })

test('preview-only catalog entries are hidden, full tracks stay', () => {
  const previewOnly = mapItunesResult({
    trackName: 'Preview Song', artistName: 'Rahat Fateh Ali Khan',
    collectionName: 'Album', trackTimeMillis: 30000,
    previewUrl: 'https://example.com/p.m4a',
  })
  assert.equal(previewOnly.duration, 0)
  assert.equal('previewUrl' in previewOnly, false)
  assert.equal(isPreviewOnlyTrack(previewOnly), true)
  const full = mapItunesResult({
    trackName: 'Full Song', artistName: 'Rahat Fateh Ali Khan',
    collectionName: 'Album', trackTimeMillis: 286000,
    previewUrl: 'https://example.com/p.m4a',
  })
  const deezerPreview = mapDeezer([{
    title: 'Clip', duration: 30, preview: 'https://example.com/p.mp3',
    artist: { name: 'A' }, album: { title: 'Al' },
  }])[0]
  const audiusUnknown = track({ source: 'audius', duration: 0 })
  const visible = hidePreviewOnly([previewOnly, full, deezerPreview, audiusUnknown])
  assert.deepEqual(visible.map((t) => t.title), ['Full Song', 'Song'])
})

test('stored preview-only tracks vanish from library/queue lists', () => {
  const out = sanitizeTracks([
    track({ id: 'a', source: 'itunes', duration: 30 }),
    track({ id: 'b', source: 'deezer', duration: 0 }),
    track({ id: 'c', source: 'itunes', duration: 286 }),
    track({ id: 'd', source: 'saavn', duration: 30 }),
  ])
  assert.deepEqual(out.map((t) => t.id), ['c', 'd'])
})

test('preview-length candidate never wins matching unless song is genuinely short', () => {
  const want = { title: 'Tum Jo Aaye', artist: 'Rahat Fateh Ali Khan', duration: 0 }
  const clip = { title: 'Tum Jo Aaye', artist: 'Rahat Fateh Ali Khan', duration: 30 }
  const full = { title: 'Tum Jo Aaye', artist: 'Rahat Fateh Ali Khan, Tulsi Kumar', duration: 286 }
  assert.equal(pickBestMatch(want, [clip]), null)
  assert.equal(pickBestMatch(want, [clip, full]), full)
  const interlude = { title: 'Intro', artist: 'Arijit Singh', duration: 30 }
  assert.equal(pickBestMatch(interlude, [{ ...interlude }]).duration, 30)
})

test('preview stream guard blocks clips, allows genuine short songs', () => {
  assert.equal(isPreviewStream(30, 286), true)
  assert.equal(isPreviewStream(30, 0), true)
  assert.equal(isPreviewStream(30, 30), false)
  assert.equal(isPreviewStream(286, 286), false)
})

test('resolve queries widen: title+artist first, then lead/album/bare/folded', () => {
  const q = streamResolveQueries({
    title: 'Raataan Lambiyan (From "Shershaah")',
    artist: 'Jubin Nautiyal, Asees Kaur',
    album: 'Shershaah',
  })
  // Title+artist first: album-first burned a search per play on
  // compilation names and multiplied calls into rate limits.
  assert.equal(q[0], 'Raataan Lambiyan Jubin Nautiyal, Asees Kaur')
  assert.ok(q.some((x) => x.includes('Shershaah')))
  assert.ok(q.some((x) => x === 'Raataan Lambiyan Jubin Nautiyal'))
  // Compilation albums never become a query variant.
  const comp = streamResolveQueries({
    title: 'Zaroori Tha', artist: 'Rahat Fateh Ali Khan',
    album: 'Best of Rahat Fateh Ali Khan',
  })
  assert.ok(!comp.some((x) => x.includes('Best of')))
  assert.ok(q.some((x) => x.startsWith('ratan lambiyan')))
  assert.equal(new Set(q.map((x) => x.toLowerCase())).size, q.length)
  assert.ok(q.length <= 6)
})
