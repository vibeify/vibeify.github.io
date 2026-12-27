import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanPlainLyrics, parseSynced } from '../src/services/lyrics.ts'

test('screenshot shape: roman Hindi + parenthesised English translation removed, timestamps intact', () => {
  const lines = parseSynced([
    '[00:49.00]Ho, tum jo aaye zindagi mein, baat ban gayi',
    '[00:53.50](Oh, since you came into my life, everything turned out perfect)',
    '[00:58.00]Sapne teri chaahaton ke',
    '[01:01.00](Dreams of your love...)',
    '[01:04.00]Dekhte hain ab hum nigaahon se',
    '[01:08.00](Now we see them with our eyes)',
  ].join('\n'))
  assert.deepEqual(lines.map((l) => l.text), [
    'Ho, tum jo aaye zindagi mein, baat ban gayi',
    'Sapne teri chaahaton ke',
    'Dekhte hain ab hum nigaahon se',
  ])
  assert.deepEqual(lines.map((l) => l.time), [49, 58, 64])
})

test('Devanagari original + English translation removed; Devanagari backing kept', () => {
  const lines = parseSynced([
    '[00:10.00]जो तेरे इश्क़ में बहका पहले से ही क्या उसे बहकाना',
    '[00:15.00](What is there to mislead in one already lost in your love)',
    '[00:20.00]ओ ज़ालिमा ओ ज़ालिमा',
    '[00:24.00](ओ ज़ालिमा)',
    '[00:28.00]जो तेरी ख़ातिर तड़पे पहले से ही क्या उसे तड़पाना',
    '[00:33.00](What is there to torment in one already suffering for you)',
  ].join('\n'))
  assert.deepEqual(lines.map((l) => l.text), [
    'जो तेरे इश्क़ में बहका पहले से ही क्या उसे बहकाना',
    'ओ ज़ालिमा ओ ज़ालिमा',
    '(ओ ज़ालिमा)',
    'जो तेरी ख़ातिर तड़पे पहले से ही क्या उसे तड़पाना',
  ])
})

test('English song: genuine parenthetical backing vocals kept', () => {
  const lines = parseSynced([
    '[00:05.00]I found a love for me',
    '[00:09.00](yeah, yeah)',
    '[00:12.00]Darling just dive right in and follow my lead',
    '[00:17.00](follow my lead)',
    '[00:20.00]Well I found a girl beautiful and sweet',
    '[00:25.00](oh, I never knew you were the someone waiting for me)',
  ].join('\n'))
  assert.equal(lines.length, 6)
  assert.equal(lines[1].text, '(yeah, yeah)')
  assert.equal(lines[5].text, '(oh, I never knew you were the someone waiting for me)')
})

test('no-translation Hindi lyrics unchanged; lone short English ad-lib kept', () => {
  const raw = [
    '[00:05.00]Tum hi ho, ab tum hi ho',
    '[00:10.00]Zindagi ab tum hi ho',
    '[00:15.00](I love you)',
    '[00:20.00]Chain bhi, mera dard bhi',
    '[00:25.00]Meri aashiqui ab tum hi ho',
  ].join('\n')
  const lines = parseSynced(raw)
  assert.equal(lines.length, 5)
  assert.equal(lines[2].text, '(I love you)')
})

test('non-parenthesised alternating translation removed; English verse block kept', () => {
  const lines = parseSynced([
    '[00:05.00]Dil diyaan gallaan karange naal naal beh ke',
    '[00:10.00]We will talk about the heart sitting together',
    '[00:15.00]Akh naale akh nu mila ke',
    '[00:20.00]Looking into each other eyes with love',
    '[00:25.00]Dil diyaan gallaan haaye',
    '[00:30.00]Karange roz roz beh ke',
  ].join('\n'))
  assert.ok(!lines.some((l) => l.text.startsWith('We will')))
  assert.ok(!lines.some((l) => l.text.startsWith('Looking into')))

  const verse = parseSynced([
    '[00:05.00]Tum hi ho, ab tum hi ho',
    '[00:10.00]Zindagi ab tum hi ho',
    '[00:15.00]I will love you till the end of time',
    '[00:20.00]You are the only one on my mind',
    '[00:25.00]Chain bhi, mera dard bhi',
    '[00:30.00]Meri aashiqui ab tum hi ho',
  ].join('\n'))
  assert.equal(verse.length, 6)
})

test('plain lyrics: translation + section/credit junk stripped, blanks sane', () => {
  const plain = cleanPlainLyrics([
    '[Verse 1]',
    'Ho, tum jo aaye zindagi mein, baat ban gayi',
    '(Oh, since you came into my life, everything turned out perfect)',
    'Sapne teri chaahaton ke',
    '(Dreams of your love...)',
    '',
    'Lyrics by Kumaar',
  ].join('\n'))
  assert.equal(plain, 'Ho, tum jo aaye zindagi mein, baat ban gayi\nSapne teri chaahaton ke')
})

test('inline translation tail stripped from a Hindi line', () => {
  const lines = parseSynced([
    '[00:05.00]Tum jo aaye zindagi mein (since you came into my life)',
    '[00:10.00]Baat ban gayi, sapne teri chaahaton ke',
    '[00:15.00](Dreams of your love are all I see now)',
    '[00:20.00]Dekhte hain ab hum nigaahon se',
    '[00:25.00](Now we see them with our own eyes)',
  ].join('\n'))
  assert.equal(lines[0].text, 'Tum jo aaye zindagi mein')
  assert.equal(lines.length, 3)
})
