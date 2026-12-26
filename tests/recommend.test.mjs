import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildTasteProfile,
  scoreCandidate,
  selectDiverse,
  detectLanguage,
} from '../src/services/recommend.ts'

const track = (id, title, artist, duration = 240) => ({
  id, title, artist, duration, artwork: `https://img.example/${id}.jpg`,
})

const emptyInput = {
  liked: [], recent: [], followedArtists: [], playlists: [],
  savedAlbums: [], artistStats: [], trackPlays: {},
}

const arijitProfile = () => buildTasteProfile({
  ...emptyInput,
  liked: [
    track('l1', 'Tum Hi Ho', 'Arijit Singh'),
    track('l2', 'Kesariya', 'Arijit Singh'),
    track('l3', 'Ilahi', 'Arijit Singh'),
  ],
  recent: [track('r1', 'Apna Bana Le', 'Arijit Singh')],
  followedArtists: ['Arijit Singh'],
})

test('taste profile: liked artist outweighs an unheard artist', () => {
  const p = arijitProfile()
  assert.equal(p.topArtists[0].name, 'Arijit Singh')
  assert.ok(p.artistWeights['arijit singh'] > 0)
  assert.equal(p.artistWeights['ed sheeran'] || 0, 0)
  assert.equal(p.hasHistory, true)
})

test('taste profile: same liked song via two catalog copies counts once', () => {
  const once = buildTasteProfile({
    ...emptyInput,
    liked: [track('a', 'Tum Hi Ho', 'Arijit Singh')],
  })
  const twice = buildTasteProfile({
    ...emptyInput,
    liked: [
      track('a', 'Tum Hi Ho', 'Arijit Singh'),
      track('b', 'Tum Hi Ho (From "Aashiqui 2")', 'Mithoon'),
    ],
  })
  assert.equal(
    twice.artistWeights['arijit singh'],
    once.artistWeights['arijit singh'],
  )
})

test('taste profile: blend weights always sum to 1, guest leans popularity', () => {
  const guest = buildTasteProfile(emptyInput)
  const sum = Object.values(guest.blendWeights).reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9)
  assert.equal(guest.hasHistory, false)
  assert.ok(guest.blendWeights.popularity > guest.blendWeights.behaviour)
  const established = arijitProfile()
  const sum2 = Object.values(established.blendWeights).reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(sum2 - 1) < 1e-9)
  assert.ok(established.historyStrength > 0)
})

test('scoreCandidate: favourite artist beats unrelated artist', () => {
  const p = arijitProfile()
  const fav = scoreCandidate(
    { track: track('c1', 'Chaleya', 'Arijit Singh'), bestPos: 5, pools: 1, source: 'test' },
    p,
  )
  const other = scoreCandidate(
    { track: track('c2', 'Shape of You', 'Ed Sheeran'), bestPos: 5, pools: 1, source: 'test' },
    p,
  )
  assert.ok(fav && other)
  assert.ok(fav.score > other.score, `${fav.score} should beat ${other.score}`)
  assert.ok(fav.reason.length > 0)
})

test('scoreCandidate: liked, not-interested and short clips are hard-excluded', () => {
  const p = buildTasteProfile({
    ...emptyInput,
    liked: [track('l1', 'Tum Hi Ho', 'Arijit Singh')],
    notInterested: [{ track: track('n1', 'Bad Song', 'Someone'), at: Date.now() }],
  })
  const cand = (t) => ({ track: t, bestPos: 0, pools: 1, source: 'test' })
  // Same song, different catalog id: still excluded by title.
  assert.equal(scoreCandidate(cand(track('x1', 'Tum Hi Ho (From "Aashiqui 2")', 'Mithoon')), p), null)
  assert.equal(scoreCandidate(cand(track('x2', 'Bad Song', 'Someone')), p), null)
  assert.equal(scoreCandidate(cand(track('x3', 'Tiny Clip', 'Arijit Singh', 30)), p), null)
})

test('selectDiverse: artist cap, no duplicate songs, cross-row claim respected', () => {
  const mk = (t, score, kind = 'taste') => ({
    track: t, score, kind, reason: 'test',
    breakdown: { content: score, collaborative: 0, behaviour: 0, discovery: 0, popularity: 0 },
  })
  const scored = [
    mk(track('a1', 'Song One', 'Arijit Singh'), 99),
    mk(track('a2', 'Song Two', 'Arijit Singh'), 98),
    mk(track('a3', 'Song Three', 'Arijit Singh'), 97),
    mk(track('a4', 'Song Four', 'Arijit Singh'), 96),
    mk(track('b1', 'Other One', 'Shreya Ghoshal'), 90),
    mk(track('c1', 'Other Two', 'Sonu Nigam'), 89),
    mk(track('d1', 'Other Three', 'Jubin Nautiyal'), 88),
    mk(track('e1', 'Other Four', 'Armaan Malik'), 87),
    // Duplicate of Song One under a movie-suffix title.
    mk(track('a1x', 'Song One (From "Some Film")', 'Pritam'), 95),
  ]
  const out = selectDiverse(scored, 6, { maxPerArtist: 2, exploreRatio: 0 })
  assert.equal(out.length, 6)
  const arijit = out.filter((r) => r.track.artist === 'Arijit Singh')
  assert.ok(arijit.length <= 2, `artist cap broken: ${arijit.length}`)
  const titles = out.map((r) => r.track.title.replace(/\s*\(From.*$/, ''))
  assert.equal(new Set(titles).size, titles.length, 'duplicate song in row')

  // A title claimed by an earlier row never reappears.
  const claimed = selectDiverse(scored, 6, {
    maxPerArtist: 2, exploreRatio: 0, usedTitles: new Set(['song one']),
  })
  assert.ok(!claimed.some((r) => r.track.id === 'a1' || r.track.id === 'a1x'))
})

test('selectDiverse: same artist is not back-to-back when avoidable', () => {
  const mk = (t, score) => ({
    track: t, score, kind: 'taste', reason: 'test',
    breakdown: { content: score, collaborative: 0, behaviour: 0, discovery: 0, popularity: 0 },
  })
  const out = selectDiverse([
    mk(track('a1', 'Alpha', 'Artist A'), 99),
    mk(track('a2', 'Beta', 'Artist A'), 98),
    mk(track('b1', 'Gamma', 'Artist B'), 97),
    mk(track('b2', 'Delta', 'Artist B'), 96),
  ], 4, { maxPerArtist: 2, exploreRatio: 0 })
  for (let i = 1; i < out.length; i++) {
    assert.notEqual(out[i].track.artist, out[i - 1].track.artist)
  }
})

test('detectLanguage: script and known-artist signals', () => {
  assert.equal(detectLanguage(track('1', 'Tum Hi Ho', 'Arijit Singh')), 'hindi')
  assert.equal(detectLanguage(track('2', 'Shape of You', 'Ed Sheeran')), 'english')
})
