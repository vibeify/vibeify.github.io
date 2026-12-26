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

import { withoutSongs, rankTracks, searchFallbackQueries } from '../src/utils/format.ts'

test('cross-row claiming: a claimed song never reappears in a later row', () => {
  const claimed = [{ id: 's', title: 'Tum Hi Ho', artist: 'Arijit Singh', duration: 262, artwork: 'x' }]
  const laterRow = [
    { id: 'a', title: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Mithoon', duration: 262, artwork: 'y' },
    { id: 'b', title: 'Ilahi', artist: 'Arijit Singh', duration: 219, artwork: 'z' },
    { id: 'c', title: 'Ilahi (From "Yeh Jawaani Hai Deewani")', artist: 'Pritam', duration: 219, artwork: 'w' },
  ]
  const out = withoutSongs(laterRow, claimed)
  assert.deepEqual(out.map((t) => t.id), ['b'])
})

test('matchConfidence separates explicit/clean and far-duration edits', () => {
  const want = { title: 'Kesariya', artist: 'Arijit Singh', duration: 268, explicit: false }
  assert.equal(matchConfidence(want, { title: 'Kesariya (Explicit)', artist: 'Arijit Singh', duration: 268, explicit: true }), 0)
  assert.equal(matchConfidence(want, { title: 'Kesariya', artist: 'Arijit Singh', duration: 268, explicit: true }), 0)
  // Unknown explicitness on the candidate (Saavn) must not block.
  assert.ok(matchConfidence(want, { title: 'Kesariya', artist: 'Arijit Singh', duration: 269 }) >= 60)
  // Same title+artist but a much longer edit is not the picked recording.
  assert.ok(matchConfidence(want, { title: 'Kesariya', artist: 'Arijit Singh', duration: 390 }) < 60)
})

test('rankTracks: one-letter typo still ranks the right track first', () => {
  const tracks = [
    { id: '1', title: 'Chaleya', artist: 'Anirudh Ravichander', duration: 200, artwork: 'a' },
    { id: '2', title: 'Kesariya', artist: 'Arijit Singh', duration: 268, artwork: 'b' },
  ]
  assert.equal(rankTracks(tracks, 'kesaria')[0].id, '2')
  assert.equal(rankTracks(tracks, 'arjit singh')[0].id, '2')
})

test('searchFallbackQueries rescues filler/stretched typos, bounded', () => {
  const out = searchFallbackQueries('arijiit singhh songs')
  assert.ok(out.length >= 1 && out.length <= 4)
  assert.ok(out.some((q) => q.toLowerCase().includes('arijit')))
})

test('rankTracks: live "kesaria" failure — typo title beats obscure exact artist', () => {
  // Shape of the live result set 2026-12-26: exact-name obscure artist
  // and a title starting with the typed word ranked above "Kesariya".
  const tracks = [
    { id: 'obscure', title: 'It Is What It Is', artist: 'Kesaria', duration: 210, artwork: 'a' },
    { id: 'balam', title: 'Kesaria Balam', artist: 'Folk Singer', duration: 240, artwork: 'b' },
    { id: 'filler1', title: 'Chaleya', artist: 'Anirudh Ravichander, Arijit Singh', duration: 200, artwork: 'c' },
    { id: 'filler2', title: 'Tum Hi Ho', artist: 'Arijit Singh', duration: 262, artwork: 'd' },
    { id: 'kesariya', title: 'Kesariya (From "Brahmastra")', artist: 'Pritam, Arijit Singh', duration: 268, artwork: 'e' },
  ]
  const out = rankTracks(tracks, 'kesaria')
  assert.equal(out[0].id, 'kesariya')
  assert.ok(out.findIndex((t) => t.id === 'obscure') > out.findIndex((t) => t.id === 'balam'))
  // Exact spelling stays first.
  assert.equal(rankTracks(tracks, 'Kesariya')[0].id, 'kesariya')
})

test('rankTracks: artist intent unchanged — full name and typo artist', () => {
  const arijit = Array.from({ length: 8 }, (_, i) => ({
    id: `a${i}`, title: `Song Number ${i}`, artist: 'Arijit Singh', duration: 240, artwork: 'x',
  }))
  const tracks = [
    { id: 'other', title: 'Arijit Singh Tribute', artist: 'Cover Band', duration: 240, artwork: 'y' },
    ...arijit,
    { id: 'unrelated', title: 'Kesariya', artist: 'Pritam', duration: 268, artwork: 'z' },
  ]
  // Full artist name: his tracks lead, unrelated title match trails.
  const byName = rankTracks(tracks, 'Arijit Singh')
  assert.ok(byName.slice(0, 8).every((t) => t.artist.includes('Arijit Singh') && t.id !== 'other'))
  // One-word artist name with a page full of his credits stays on top.
  assert.ok(rankTracks(tracks, 'arijit').slice(0, 8).every((t) => t.id.startsWith('a')))
  // Typo artist: his tracks rise above unrelated results.
  const typo = rankTracks(tracks, 'arjit')
  assert.ok(typo.slice(0, 8).every((t) => t.id.startsWith('a')))
  assert.ok(typo.findIndex((t) => t.id === 'unrelated') >= 8)
})
