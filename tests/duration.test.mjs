import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalDuration, dedupe, dedupeTitles, fmtTime, isPreviewDuration,
  matchConfidence, mergeTrackCopies, pickBestMatch, sanitizeTrack,
} from '../src/utils/format.ts'
import { catalogDuration, mapDeezer, mapItunesResult } from '../src/services/api/catalog.ts'
import { normalizeSaavnTracks } from '../src/services/api/saavn.ts'

const T = (over) => ({
  id: 'x', title: 'Tum Jo Aaye', artist: 'Rahat Fateh Ali Khan, Tulsi Kumar',
  duration: 286, artwork: 'a', ...over,
})

test('iTunes trackTimeMillis 286000 -> 4:46, preview 30s ignored', () => {
  const full = mapItunesResult({
    trackName: 'Tum Jo Aaye', artistName: 'Pritam',
    collectionName: 'Once Upon A Time In Mumbaai',
    trackTimeMillis: 286000, previewUrl: 'https://example.com/p.m4a',
  })
  assert.equal(full.duration, 286)
  assert.equal(fmtTime(full.duration), '4:46')
  const previewOnly = mapItunesResult({
    trackName: 'Tum Jo Aaye', artistName: 'Pritam',
    trackTimeMillis: 30000, previewUrl: 'https://example.com/p.m4a',
  })
  assert.equal(previewOnly.duration, 0) // unknown, never 0:30
  assert.ok(!previewOnly.id.includes('.30.'))
})

test('Deezer duration seconds; preview-length beside preview -> unknown', () => {
  const [full] = mapDeezer([{ title: 'Tum Jo Aaye', duration: 286, preview: 'https://e/p.mp3', artist: { name: 'Pritam' } }])
  assert.equal(full.duration, 286)
  const [prev] = mapDeezer([{ title: 'Tum Jo Aaye', duration: 30, preview: 'https://e/p.mp3', artist: { name: 'Pritam' } }])
  assert.equal(prev.duration, 0)
  // No preview URL: a genuine 30s interlude keeps its real duration.
  const [interlude] = mapDeezer([{ title: 'Intro', duration: 30, artist: { name: 'Pritam' } }])
  assert.equal(interlude.duration, 30)
})

test('unit guards: ms never displays as hours, seconds stay seconds', () => {
  assert.equal(catalogDuration(286000, { millis: true }), 286)
  assert.equal(catalogDuration(286), 286)
  assert.equal(catalogDuration(286000), 286) // ms leaked into a seconds field
  assert.equal(catalogDuration('286'), 286)
  assert.equal(catalogDuration(0), 0)
  assert.equal(catalogDuration(undefined), 0)
  const [saavn] = normalizeSaavnTracks([
    { id: 's1', title: 'Tum Jo Aaye', artist: 'Pritam', duration: 286 },
  ])
  assert.equal(saavn.duration, 286)
  const [saavnMs] = normalizeSaavnTracks([
    { id: 's2', title: 'Tum Jo Aaye', artist: 'Pritam', duration: 286000 },
  ])
  assert.equal(saavnMs.duration, 286)
  // Saavn has no preview: genuine short track unchanged.
  const [short] = normalizeSaavnTracks([
    { id: 's3', title: 'Intro', artist: 'Pritam', duration: 30 },
  ])
  assert.equal(short.duration, 30)
})

test('merge: preview copy + full copy -> real duration everywhere', () => {
  const previewCopy = T({ id: 'ext2.a', duration: 30, source: 'deezer', artwork: 'big' })
  const fullCopy = T({ id: 'ext2.b', duration: 286, source: 'itunes', artwork: '' })
  assert.equal(mergeTrackCopies(previewCopy, fullCopy).duration, 286)
  assert.equal(mergeTrackCopies(fullCopy, previewCopy).duration, 286)
  assert.equal(dedupe([previewCopy, fullCopy])[0].duration, 286)
  assert.equal(dedupeTitles([previewCopy, fullCopy])[0].duration, 286)
})

test('canonical duration: same recording, one number across sources', () => {
  // Sources disagree by seconds; higher-trust source wins either order.
  const itunes = T({ duration: 286, source: 'itunes' })
  const deezer = T({ duration: 283, source: 'deezer' })
  assert.equal(canonicalDuration(itunes, deezer), 286)
  assert.equal(canonicalDuration(deezer, itunes), 286)
  const saavn = T({ duration: 287, source: 'saavn' })
  assert.equal(canonicalDuration(saavn, itunes), 287)
  // Different edits (>15s apart): winner keeps its own, no attach.
  const edit = T({ duration: 200, source: 'itunes' })
  assert.equal(canonicalDuration(edit, T({ duration: 286, source: 'deezer' })), 200)
  // Genuine short track unchanged when both copies agree it is short.
  const introA = T({ title: 'Intro', duration: 30, source: 'audius' })
  const introB = T({ title: 'Intro', duration: 30, source: 'musicbrainz' })
  assert.equal(canonicalDuration(introA, introB), 30)
})

test('matching: preview want-duration no longer blocks the real song', () => {
  const want = { title: 'Tum Jo Aaye', artist: 'Rahat Fateh Ali Khan', duration: 30 }
  const candidate = T({ duration: 286 })
  assert.ok(matchConfidence(want, candidate) >= 60)
  assert.equal(pickBestMatch(want, [candidate])?.duration, 286)
  // Same-title different recording still separated by real durations.
  const wantFull = { title: 'Tum Jo Aaye', artist: 'Rahat Fateh Ali Khan', duration: 286, album: 'Once Upon A Time In Mumbaai' }
  const wrong = T({ duration: 200, album: 'Other Film' })
  assert.ok(matchConfidence(wantFull, wrong) < 60)
})

test('stored tracks heal: saved 0:30 preview duration becomes unknown', () => {
  const healed = sanitizeTrack(T({ source: 'deezer', duration: 30, previewUrl: 'https://e/p.mp3' }))
  assert.equal(healed.duration, 0)
  const genuine = sanitizeTrack(T({ source: 'audius', duration: 30 }))
  assert.equal(genuine.duration, 30)
  assert.ok(isPreviewDuration(30) && !isPreviewDuration(286) && !isPreviewDuration(45))
})
