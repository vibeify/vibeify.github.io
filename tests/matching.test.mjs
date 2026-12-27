import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sameSong, dedupe, matchConfidence, normTitle, pickBestMatch } from '../src/utils/format.ts'
import { extId, parseExtId, isExtId } from '../src/services/api/catalog.ts'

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

test('pickBestMatch: same title+artist, different album/duration -> album+duration wins', () => {
  const want = { title: 'Tum Hi Ho', artist: 'Arijit Singh', album: 'Aashiqui 2', duration: 262, releaseYear: 2013 }
  const wrongAlbum = { id: 'wrong', title: 'Tum Hi Ho', artist: 'Arijit Singh', album: 'Romantic Hits', duration: 262, releaseYear: 2013 }
  const right = { id: 'right', title: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Arijit Singh, Mithoon', album: 'Aashiqui 2', duration: 261, releaseYear: 2013 }
  assert.equal(pickBestMatch(want, [wrongAlbum, right]).id, 'right')
  // Duration alone separates when album is unknown on candidates.
  const wantDur = { title: 'Heeriye', artist: 'Arijit Singh', duration: 194 }
  const longEdit = { id: 'long', title: 'Heeriye', artist: 'Arijit Singh', duration: 251 }
  const exact = { id: 'exact', title: 'Heeriye', artist: 'Arijit Singh', duration: 195 }
  assert.equal(pickBestMatch(wantDur, [longEdit, exact]).id, 'exact')
})

test('pickBestMatch: remix/live/cover never beats the original (and vice versa)', () => {
  const want = { title: 'Kesariya', artist: 'Arijit Singh', album: 'Brahmastra', duration: 268 }
  const candidates = [
    { id: 'remix', title: 'Kesariya (DJ Remix)', artist: 'Arijit Singh', album: 'Brahmastra', duration: 268 },
    { id: 'live', title: 'Kesariya (Live)', artist: 'Arijit Singh', album: 'Brahmastra', duration: 268 },
    { id: 'cover', title: 'Kesariya (Cover)', artist: 'Arijit Singh', album: 'Brahmastra', duration: 268 },
    { id: 'slowed', title: 'Kesariya (Slowed + Reverb)', artist: 'Arijit Singh', album: 'Brahmastra', duration: 268 },
    { id: 'orig', title: 'Kesariya', artist: 'Arijit Singh', album: 'Brahmastra', duration: 269 },
  ]
  assert.equal(pickBestMatch(want, candidates).id, 'orig')
  const wantRemix = { ...want, title: 'Kesariya (DJ Remix)' }
  assert.equal(pickBestMatch(wantRemix, candidates).id, 'remix')
})

test('pickBestMatch: same title, different artist is not the song', () => {
  const want = { title: 'Pasoori', artist: 'Ali Sethi', duration: 224 }
  const other = { id: 'other', title: 'Pasoori', artist: 'Cover Band', duration: 224 }
  assert.ok(matchConfidence(want, other) < 60)
  assert.equal(pickBestMatch(want, [other]), null)
  const right = { id: 'right', title: 'Pasoori', artist: 'Ali Sethi, Shae Gill', duration: 225 }
  assert.equal(pickBestMatch(want, [other, right]).id, 'right')
  // Composer-vs-singer credit survives on album evidence.
  const composer = { title: 'Tum Hi Ho', artist: 'Mithoon', album: 'Aashiqui 2', duration: 262 }
  const singer = { id: 'singer', title: 'Tum Hi Ho', artist: 'Arijit Singh', album: 'Aashiqui 2', duration: 262 }
  assert.equal(pickBestMatch(composer, [singer]).id, 'singer')
})

test('pickBestMatch: far duration rejected when a close candidate exists', () => {
  const want = { title: 'Ilahi', artist: 'Arijit Singh', album: 'Yeh Jawaani Hai Deewani', duration: 219 }
  const far = { id: 'far', title: 'Ilahi', artist: 'Arijit Singh', album: 'Yeh Jawaani Hai Deewani', duration: 300 }
  const close = { id: 'close', title: 'Ilahi', artist: 'Arijit Singh', duration: 221 }
  assert.equal(pickBestMatch(want, [far, close]).id, 'close')
  // No better candidate: a moderately-off duration still plays rather
  // than falling to a 30s preview.
  const only = { id: 'only', title: 'Ilahi', artist: 'Arijit Singh', album: 'Yeh Jawaani Hai Deewani', duration: 239 }
  assert.equal(pickBestMatch(want, [only]).id, 'only')
})

test('ext2 id carries album/duration/year; ext1 still parses', () => {
  const id = extId('Tum Hi Ho', 'Arijit Singh', { album: 'Aashiqui 2', duration: 262, releaseYear: 2013, explicit: false })
  assert.ok(isExtId(id))
  assert.deepEqual(parseExtId(id), {
    title: 'Tum Hi Ho', artist: 'Arijit Singh', album: 'Aashiqui 2',
    duration: 262, releaseYear: 2013, explicit: false,
  })
  const otherAlbum = extId('Tum Hi Ho', 'Arijit Singh', { album: 'Romantic Hits', duration: 240, releaseYear: 2020 })
  assert.notEqual(id, otherAlbum) // same name, distinct identity
  const legacy = `ext1.${Buffer.from('Tum Hi Ho').toString('base64url')}.${Buffer.from('Arijit Singh').toString('base64url')}`
  assert.ok(isExtId(legacy))
  assert.deepEqual(parseExtId(legacy), { title: 'Tum Hi Ho', artist: 'Arijit Singh' })
})

test('regression: artist-profile full songs resolve despite compilation album', () => {
  // Live regression 2026-12-27: Rahat Fateh Ali Khan profile songs
  // toasted "Full song unavailable" after preview-hide deploy.
  // Want shapes = iTunes/Deezer catalog copies (compilation/single
  // albums, canonical duration); candidates = own-API search shape
  // (no album/year fields, album only via '(From "…")' suffix,
  // primary-artists credit, duration seconds).
  const cases = [
    { // Dekhte Dekhte 4:16 — single-packaging album, composer first
      want: { title: 'Dekhte Dekhte', artist: 'Atif Aslam', album: 'Dekhte Dekhte (From "Batti Gul Meter Chalu") - Single', duration: 256, releaseYear: 2018 },
      cand: { id: 'a', title: 'Dekhte Dekhte (From "Batti Gul Meter Chalu")', artist: 'Rochak Kohli, Atif Aslam', album: 'Batti Gul Meter Chalu', duration: 249 },
    },
    { // Dekhte Dekhte via compilation copy, duration off by 7s
      want: { title: 'Dekhte Dekhte', artist: 'Atif Aslam', album: 'Best of Atif Aslam', duration: 256 },
      cand: { id: 'b', title: 'Dekhte Dekhte (From "Batti Gul Meter Chalu")', artist: 'Rochak Kohli, Atif Aslam', album: 'Batti Gul Meter Chalu', duration: 249 },
    },
    { // Zaroori Tha 5:42 — compilation want, single-title candidate album, 14s gap
      want: { title: 'Zaroori Tha', artist: 'Rahat Fateh Ali Khan', album: 'Best of Rahat Fateh Ali Khan', duration: 342 },
      cand: { id: 'c', title: 'Zaroori Tha', artist: 'Rahat Fateh Ali Khan', album: 'Zaroori Tha', duration: 356 },
    },
    { // Mann Ki Lagan 4:52
      want: { title: 'Mann Ki Lagan', artist: 'Rahat Fateh Ali Khan', album: 'Romantic Hits', duration: 292 },
      cand: { id: 'd', title: 'Mann Ki Lagan (From "Paap")', artist: 'Rahat Fateh Ali Khan', album: 'Paap', duration: 293 },
    },
    { // Tere Mast Mast Do Nain 5:58 — duet credit order differs
      want: { title: 'Tere Mast Mast Do Nain', artist: 'Rahat Fateh Ali Khan', album: 'Dabangg', duration: 358 },
      cand: { id: 'e', title: 'Tere Mast Mast Do Nain (From "Dabangg")', artist: 'Shreya Ghoshal, Rahat Fateh Ali Khan', album: 'Dabangg', duration: 355 },
    },
    { // Dil To Bachcha Hai — compilation want album
      want: { title: 'Dil To Bachcha Hai', artist: 'Rahat Fateh Ali Khan', album: 'Rahat Fateh Ali Khan - Hits', duration: 334 },
      cand: { id: 'f', title: 'Dil To Bachcha Hai (From "Ishqiya")', artist: 'Rahat Fateh Ali Khan', album: 'Ishqiya', duration: 330 },
    },
  ]
  for (const { want, cand } of cases) {
    assert.ok(matchConfidence(want, cand) >= 60, `${want.title} scored ${matchConfidence(want, cand)}`)
    assert.equal(pickBestMatch(want, [cand])?.id, cand.id, want.title)
  }
})

test('regression guards: wrong artist / preview clip still never play', () => {
  const want = { title: 'Zaroori Tha', artist: 'Rahat Fateh Ali Khan', album: 'Best of Rahat Fateh Ali Khan', duration: 342 }
  const cover = { id: 'cover', title: 'Zaroori Tha', artist: 'Cover Band', duration: 342 }
  assert.equal(pickBestMatch(want, [cover]), null)
  const clip = { id: 'clip', title: 'Zaroori Tha', artist: 'Rahat Fateh Ali Khan', duration: 30 }
  assert.equal(pickBestMatch(want, [clip]), null)
  const live = { id: 'live', title: 'Zaroori Tha (Live)', artist: 'Rahat Fateh Ali Khan', duration: 342 }
  assert.equal(pickBestMatch(want, [live]), null)
  // Same title+artist, right album still beats wrong album.
  const wantAlbum = { title: 'Tum Hi Ho', artist: 'Arijit Singh', album: 'Aashiqui 2', duration: 262 }
  const wrong = { id: 'wrong', title: 'Tum Hi Ho', artist: 'Arijit Singh', album: 'Romantic Hits', duration: 262 }
  const right = { id: 'right', title: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Arijit Singh', album: 'Aashiqui 2', duration: 262 }
  assert.equal(pickBestMatch(wantAlbum, [wrong, right]).id, 'right')
})
