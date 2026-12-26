import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sameSong, dedupe, matchConfidence, normTitle } from '../src/utils/format.ts'

test('sameSong collapses movie-suffix copies', () => {
  assert.equal(sameSong(
    { title: 'Tum Hi Ho', artist: 'Arijit Singh' },
    { title: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Mithoon' },
  ), true)
})

test('sameSong keeps different songs apart', () => {
  assert.equal(sameSong(
    { title: 'Tum Hi Ho', artist: 'Arijit Singh' },
    { title: 'Tum Hi Aana', artist: 'Jubin Nautiyal' },
  ), false)
})

test('dedupe removes cross-source duplicates, keeps distinct songs', () => {
  const out = dedupe([
    { id: '1', title: 'Apna Bana Le', artist: 'Arijit Singh', duration: 261, artwork: 'a' },
    { id: 'ext1.x', title: 'Apna Bana Le (From "Bhediya")', artist: 'Sachin-Jigar', duration: 261, artwork: 'b' },
    { id: '2', title: 'Ilahi', artist: 'Arijit Singh', duration: 219, artwork: 'c' },
  ])
  assert.equal(out.length, 2)
})

test('matchConfidence rejects wrong track and version mismatch', () => {
  const want = { title: 'Kesariya', artist: 'Arijit Singh', duration: 268 }
  assert.equal(matchConfidence(want, { title: 'Chaleya', artist: 'Arijit Singh', duration: 200 }), 0)
  assert.equal(matchConfidence(want, { title: 'Kesariya (LoFi Remix)', artist: 'Arijit Singh', duration: 268 }), 0)
  assert.ok(matchConfidence(want, { title: 'Kesariya (From "Brahmastra")', artist: 'Arijit Singh, Pritam', duration: 270 }) >= 90)
})

test('normTitle folds transliteration variants', () => {
  assert.equal(normTitle('Raataan Lambiyan'), normTitle('Rataan Lambiyan'))
})
