import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanText,
  generatePartyCode,
  isValidPartyCode,
  normalizePartyCode,
  partyCodeFromBytes,
  safeHttpsUrl,
  toggleVoter,
  validateSiteConfigPatch,
  votersFromRemote,
  votersToMap,
} from '../src/utils/validate.ts'

test('partyCodeFromBytes is deterministic and rejection-samples biased bytes', () => {
  // 248+ bytes are skipped; 0..7 map to the first 8 alphabet symbols.
  assert.equal(
    partyCodeFromBytes(new Uint8Array([255, 248, 0, 1, 2, 3, 4, 5, 6, 7])),
    'ABCDEFGH',
  )
  assert.equal(partyCodeFromBytes(new Uint8Array([1, 2, 3])), '')
})

test('generatePartyCode makes unguessable 8-character codes', () => {
  const codes = new Set(Array.from({ length: 200 }, () => generatePartyCode()))
  for (const code of codes) assert.match(code, /^[A-Z2-9]{8}$/)
  assert.ok(codes.size > 190, 'codes should not repeat')
})

test('party code normalisation and validation', () => {
  assert.equal(normalizePartyCode(' ab-cd 2345 xyz '), 'ABCD2345')
  assert.equal(isValidPartyCode('ABCD2345'), true)
  assert.equal(isValidPartyCode('ABC234'), true) // legacy local party
  assert.equal(isValidPartyCode('ABC23'), false)
  assert.equal(isValidPartyCode('abcd2345'), false)
})

test('toggleVoter enforces one vote per voter', () => {
  assert.deepEqual(toggleVoter([], 'u1'), ['u1'])
  assert.deepEqual(toggleVoter(['u1', 'u1', 'u2'], 'u1'), ['u2'])
  assert.deepEqual(toggleVoter(['u1'], ''), ['u1'])
})

test('voters remote map round-trips and legacy arrays still read', () => {
  assert.deepEqual(votersToMap(['u1', 'u1', 'u2']), { u1: true, u2: true })
  assert.deepEqual(votersFromRemote({ u1: true, u2: true, u3: false }), ['u1', 'u2'])
  assert.deepEqual(votersFromRemote(['u1', 'u1', 42]), ['u1'])
  assert.deepEqual(votersFromRemote(null), [])
})

test('validateSiteConfigPatch drops unknown/invalid fields and clamps numbers', () => {
  assert.deepEqual(
    validateSiteConfigPatch({
      siteEnabled: false,
      adBreakEverySongs: 99,
      adSkipAfterSec: -3,
      adsensePublisherId: 'ca-pub-1234567890123456',
      adsenseSlotId: 'not-a-slot',
      evil: true,
      downloadForAll: 'yes',
    }),
    {
      siteEnabled: false,
      adBreakEverySongs: 20,
      adSkipAfterSec: 0,
      adsensePublisherId: 'ca-pub-1234567890123456',
    },
  )
  assert.equal(validateSiteConfigPatch({ evil: true }), null)
  assert.equal(validateSiteConfigPatch(null), null)
  assert.deepEqual(validateSiteConfigPatch({ adsensePublisherId: '' }), {
    adsensePublisherId: '',
  })
})

test('safeHttpsUrl rejects http, credentials and junk', () => {
  assert.equal(safeHttpsUrl('https://c.saavncdn.com/a.jpg'), 'https://c.saavncdn.com/a.jpg')
  assert.equal(safeHttpsUrl('http://c.saavncdn.com/a.jpg'), '')
  assert.equal(safeHttpsUrl('javascript:alert(1)'), '')
  assert.equal(safeHttpsUrl('https://user:pass@example.com/a.jpg'), '')
  assert.equal(safeHttpsUrl('not a url'), '')
  assert.equal(safeHttpsUrl(42), '')
})

test('cleanText strips controls and bounds length', () => {
  assert.equal(cleanText('  Arijit Singh  ', 60), 'Arijit Singh')
  assert.equal(cleanText('x'.repeat(100), 10).length, 10)
  assert.equal(cleanText(null, 10, 'Guest'), 'Guest')
  assert.equal(cleanText('   ', 10, 'Guest'), 'Guest')
})
