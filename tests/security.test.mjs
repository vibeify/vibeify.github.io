import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanText,
  safeHttpsUrl,
  validateSiteConfigPatch,
} from '../src/utils/validate.ts'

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
