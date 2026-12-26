// Service-worker request classification tests (Phase 4).
// Loads the real public/sw.js in a vm with a mocked worker global
// and exercises its pure classifyRequest — no browser needed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const ORIGIN = 'https://vibeify.github.io'

function loadSw() {
  const listeners = {}
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name, fn) => { listeners[name] = fn },
    skipWaiting: () => {},
    clients: { claim: () => Promise.resolve() },
  }
  const sandbox = { self, URL, Response, console }
  vm.createContext(sandbox)
  const code = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
  vm.runInContext(code, sandbox)
  return { classify: self.__vibeifyClassify, cacheName: self.__vibeifyCacheName, listeners }
}

const { classify, cacheName, listeners } = loadSw()
const kind = (path, mode = 'cors', method = 'GET', range = false, origin = ORIGIN) =>
  classify(new URL(path, ORIGIN), mode, method, range, origin)

test('sw registers install/activate/fetch and a versioned cache name', () => {
  assert.equal(typeof listeners.install, 'function')
  assert.equal(typeof listeners.activate, 'function')
  assert.equal(typeof listeners.fetch, 'function')
  assert.match(cacheName, /^vibeify-shell-v\d+$/)
})

test('app shell navigations are shell, landing pages are page', () => {
  assert.equal(kind('/', 'navigate'), 'shell')
  assert.equal(kind('/index.html', 'navigate'), 'shell')
  assert.equal(kind('/trending-songs/', 'navigate'), 'page')
  assert.equal(kind('/privacy/', 'navigate'), 'page')
})

test('hashed assets cache-first, static files stale-while-revalidate', () => {
  assert.equal(kind('/assets/index-abc123.js'), 'asset')
  assert.equal(kind('/assets/index-abc123.css', 'style'), 'asset')
  assert.equal(kind('/manifest.webmanifest'), 'static')
  assert.equal(kind('/icons/icon-192.png', 'image'), 'static')
  assert.equal(kind('/favicon.svg', 'image'), 'static')
})

test('never intercepts apk, version.json, og-cover, siblings, cross-origin, range, non-GET', () => {
  assert.equal(kind('/vibeify.apk'), 'bypass')
  assert.equal(kind('/version.json'), 'bypass')
  assert.equal(kind('/og-cover.png', 'image'), 'bypass')
  // Sibling apps on the same origin must not overwrite the shell cache.
  assert.equal(kind('/krishna-music/', 'navigate'), 'bypass')
  assert.equal(kind('/krishna-music/index.html', 'navigate'), 'bypass')
  assert.equal(kind('/vibeify-app/', 'navigate'), 'bypass')
  // API / audio are cross-origin.
  assert.equal(
    classify(new URL('https://aac.saavncdn.com/song.mp4'), 'cors', 'GET', false, ORIGIN),
    'bypass',
  )
  assert.equal(
    classify(new URL('https://itunes.apple.com/search?term=x'), 'cors', 'GET', false, ORIGIN),
    'bypass',
  )
  // Range requests (audio seeking) and writes pass through.
  assert.equal(kind('/assets/index-abc123.js', 'cors', 'GET', true), 'bypass')
  assert.equal(kind('/', 'navigate', 'POST'), 'bypass')
})
