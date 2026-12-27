import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { RepeatMode, Track } from '../types'
import { getStreamUrl, peekResolvedDuration } from '../services/api/saavn'
import { engine } from '../services/audio/engine'
import { useLibrary } from './library'
import { QUALITY_KBPS, useSettings } from './settings'
import { useStats } from './stats'
import { useUi } from './ui'
import type { DjMoodId } from '../services/dj'
// Radio/DJ pull in the whole recommendation engine (1544 lines).
// Static imports put it in the ENTRY chunk, parsed on every website
// open before first paint; these actions are async already, so the
// engine now loads on first radio/DJ/autoplay use instead.
const loadRadio = () => import('../services/radio')
const loadDj = () => import('../services/dj')
import { recordGlobalPlay } from '../services/admin'
import { maybeAdBreak } from '../services/adGate'
import { useSiteConfig } from './siteConfig'
import { useAuth } from './auth'
import { isAdminUser } from '../services/admin'
import { prefetchLyrics } from '../services/lyrics'
import { getOfflineUrl, useOffline } from '../services/offline'
import { cachePlayedAudio } from '../services/audioCache'
import { cleanTitle, clearUnresolvableTrack, creditLine, dedupe, hidePreviewOnly, hideUnplayable, hiResArtwork, isPreviewDuration, isPreviewStream, leadArtist, markUnresolvable, sameSong, sanitizeTrack, sanitizeTracks, songKey } from '../utils/format'
import { safeJSONStorage } from '../utils/storage'
import { clampSeek, nextQueueIndex, prevQueueIndex } from '../utils/queue'
import { scheduleIdle } from '../utils/idle'
import { shouldAdvanceOnEnded } from '../utils/stableInputs'

interface PlayerState {
  queue: Track[]
  index: number
  current: Track | null
  playing: boolean
  buffering: boolean
  progress: number
  duration: number
  /** Persisted playback position of `current`, restored after reload. */
  resumeAt: number
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: RepeatMode
  expanded: boolean
  lyricsOpen: boolean
  queueOpen: boolean
  /** What is driving the queue right now (AI DJ / Radio), for UI labels. */
  sessionLabel: string | null
  history: Track[]
  playQueue: (tracks: Track[], startIndex?: number, shuffle?: boolean) => Promise<void>
  playTrack: (track: Track, queue?: Track[]) => Promise<void>
  toggle: () => Promise<void>
  next: (auto?: boolean) => Promise<void>
  prev: () => Promise<void>
  seek: (seconds: number) => void
  setVolume: (v: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  addToQueue: (t: Track) => void
  playNext: (t: Track) => void
  removeFromQueue: (i: number) => void
  reorderQueue: (from: number, to: number) => void
  jumpTo: (i: number) => Promise<void>
  setExpanded: (v: boolean) => void
  setLyricsOpen: (v: boolean) => void
  setQueueOpen: (v: boolean) => void
  setSpeed: (rate: number) => void
  startRadio: (seed: Track) => Promise<void>
  startArtistRadio: (name: string) => Promise<void>
  startAiDj: (mood: DjMoodId) => Promise<void>
  clearQueue: () => void
  saveQueueAsPlaylist: () => void
}

let loadSeq = 0
// Radio / AI DJ sequence guard: only the latest session start may
// replace the queue; a slower earlier fetch must not overwrite a
// newer radio/DJ (or a track the user started meanwhile).
let sessionSeq = 0
let autoplayFetching = false

let endedGuardKey = ''
/**
 * Everything that is not the audio itself — recent/history, stats,
 * global play count, lyrics prefetch, next-track warm-up — runs on
 * idle AFTER playback starts. Doing it synchronously on the play
 * path (plus store persists + re-renders) made every tap lag and
 * could reshuffle rows under the listener.
 */
function deferAfterPlay(track: Track) {
  scheduleIdle(() => {
    if (usePlayer.getState().current?.id !== track.id) return
    clearUnresolvableTrack(track)
    useLibrary.getState().pushRecent(track)
    useStats.getState().recordPlay(track)
    recordGlobalPlay(track)
    prefetchLyrics(track)
    const { queue, index } = usePlayer.getState()
    if (queue[index]?.id === track.id) prefetchLyrics(queue[index + 1])
    preloadNext()
  }, { timeout: 3000, fallbackDelay: 600 })
}
// --- Crossfade + gapless (dual-deck) ---
// The standby deck preloads the next track. On transition the decks
// swap: the incoming song starts at once while the outgoing one fades
// out underneath (equal-power curve, no volume dip). With crossfade
// off but gapless on, the swap happens at the very end — no silent gap.
let transitioning = false
const fadeTimers = new Map<HTMLAudioElement, ReturnType<typeof setInterval>>()
function cancelFade(deck?: HTMLAudioElement) {
  if (deck) {
    const t = fadeTimers.get(deck)
    if (t) clearInterval(t)
    fadeTimers.delete(deck)
    return
  }
  for (const t of fadeTimers.values()) clearInterval(t)
  fadeTimers.clear()
}
/** Equal-power blend: outgoing cos, incoming sin — constant loudness. */
function crossfadeRamps(
  outgoing: HTMLAudioElement,
  incoming: HTMLAudioElement,
  targetVolume: number,
  ms: number,
  done: () => void,
) {
  cancelFade(outgoing)
  cancelFade(incoming)
  const outFrom = outgoing.volume
  const started = performance.now()
  const timer = setInterval(() => {
    const p = Math.min(1, (performance.now() - started) / ms)
    const angle = (p * Math.PI) / 2
    engine.setDeckVolume(outgoing, outFrom * Math.cos(angle))
    engine.setDeckVolume(incoming, targetVolume * Math.sin(angle))
    if (p >= 1) {
      cancelFade(outgoing)
      cancelFade(incoming)
      engine.setDeckVolume(incoming, targetVolume)
      done()
    }
  }, 30)
  fadeTimers.set(outgoing, timer)
  fadeTimers.set(incoming, timer)
}
// True while a new track's stream is loading; timeupdate from the previous
// track must not paint a stale seek position onto the new one.
let loadInFlight = false
// Track whose stream is actually loaded on the active deck. While a
// new track buffers, the deck may still hold the previous song's src;
// toggle() must never resume that stale src under the new title.
let loadedTrackId = ''

// Offline blob URLs per deck, revoked when that deck loads something else.
const deckObjectUrls = new Map<HTMLAudioElement, string>()
function setDeckSrc(deck: HTMLAudioElement, url: string, isObjectUrl: boolean) {
  const prev = deckObjectUrls.get(deck)
  if (prev && prev !== url) URL.revokeObjectURL(prev)
  if (isObjectUrl) deckObjectUrls.set(deck, url)
  else deckObjectUrls.delete(deck)
  engine.loadInto(deck, url)
}

/** Saved-offline copy first (plays with no network), else the stream. */
async function resolveTrackUrl(
  track: Track,
  fresh = false,
  kbps?: number,
): Promise<{ url: string; offline: boolean }> {
  if (!fresh) {
    const offlineUrl = await getOfflineUrl(track.id).catch(() => null)
    if (offlineUrl) return { url: offlineUrl, offline: true }
  }
  // One bounded fetch per attempt — loadAndPlay retries with a fresh
  // URL; stacking getStreamUrl's own retries here hid failures behind
  // a minute of silent buffering.
  return { url: await getStreamUrl(track.id, fresh, kbps, 1, 6000, false, 'playback', track), offline: false }
}

/**
 * play() can hang forever on a stalled CDN connection (no error, no
 * canplay) — bound it so the retry/skip path always gets a chance.
 * The underlying promise keeps a catch handler so a late rejection
 * after the timeout is never an unhandled rejection.
 */
function playWithTimeout(deck: HTMLAudioElement, ms = 12000): Promise<void> {
  const p = deck.play()
  p.catch(() => {})
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Stream timed out')), ms),
    ),
  ])
}

// Last audible volume, restored when the user explicitly unmutes at
// volume 0 (otherwise unmute appears to do nothing — stuck silent).
let lastAudibleVolume = 0.9
// "Slow connection" notice while a load drags on (cleared on settle).
let slowLoadTimer: ReturnType<typeof setTimeout> | null = null
function clearSlowLoadTimer() {
  if (slowLoadTimer) clearTimeout(slowLoadTimer)
  slowLoadTimer = null
}

// Shuffle's next pick is decided early so it can preload like any other.
let plannedShuffleIndex = -1
let plannedForId = ''
function plannedNextIndex(): number {
  const { queue, index, shuffle, repeat, current, history } = usePlayer.getState()
  if (!queue.length || repeat === 'one') return -1
  if (shuffle && queue.length > 1) {
    if (plannedForId === current?.id && plannedShuffleIndex >= 0 && plannedShuffleIndex !== index && queue[plannedShuffleIndex]) {
      return plannedShuffleIndex
    }
    plannedShuffleIndex = nextQueueIndex({
      queueLength: queue.length,
      index,
      shuffle,
      repeat,
      queueKeys: queue.map((t) => songKey(t)),
      recentKeys: history.map((t) => songKey(t)),
    })
    plannedForId = current?.id ?? ''
    return plannedShuffleIndex
  }
  return nextQueueIndex({ queueLength: queue.length, index, shuffle, repeat })
}

function adBreakPending(): boolean {
  const cfg = useSiteConfig.getState()
  const auth = useAuth.getState()
  return cfg.adsEnabled && cfg.adsAdBreak && !cfg.dailyOneAd && !auth.loading && !isAdminUser(auth.user)
}

let preloadedId = ''
let warmedNextId = ''
let warmedArtworkId = ''
/** Warm the next cover (500px player size + 250px backdrop) so the
 *  full-player crossfade is instant instead of decoding on arrival.
 *  Low priority, skipped on Data Saver / save-data connections. */
function preloadNextArtwork(track: Track | undefined) {
  if (!track?.artwork || track.id === warmedArtworkId) return
  if (useSettings.getState().dataSaver) return
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (conn?.saveData) return
  warmedArtworkId = track.id
  for (const size of [500, 250]) {
    const img = new Image()
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    ;(img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'low'
    img.src = hiResArtwork(track.artwork, size) || track.artwork
  }
}
function preloadNext() {
  const { crossfadeSec, gapless, dataSaver } = useSettings.getState()
  if (crossfadeSec <= 0 && !gapless) {
    // Play-only API rule (Krishna, 2026-12-27): no next-track stream
    // warm-up call before the song plays. Artwork (free CDN) still
    // warms; the stream resolves cache-first at handover.
    if (dataSaver) return
    const { queue, current } = usePlayer.getState()
    const ni = plannedNextIndex()
    const nextTrack = ni >= 0 ? queue[ni] : undefined
    if (!nextTrack || nextTrack.id === current?.id || nextTrack.id === warmedNextId) return
    warmedNextId = nextTrack.id
    preloadNextArtwork(nextTrack)
    return
  }
  if (transitioning) return // standby deck is busy fading the old song out
  const { queue, current } = usePlayer.getState()
  const ni = plannedNextIndex()
  const nextTrack = ni >= 0 ? queue[ni] : undefined
  if (!nextTrack || nextTrack.id === current?.id) return
  if (nextTrack.id === preloadedId && engine.standby.src) return
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (conn?.saveData && !useOffline.getState().items[nextTrack.id]) return
  preloadedId = nextTrack.id
  preloadNextArtwork(nextTrack)
  void resolveTrackUrl(nextTrack, false, QUALITY_KBPS[useSettings.getState().audioQuality])
    .then(({ url, offline }) => {
      if (preloadedId !== nextTrack.id || transitioning) {
        if (offline) URL.revokeObjectURL(url)
        return
      }
      setDeckSrc(engine.standby, url, offline)
      engine.setDeckVolume(engine.standby, 0)
      engine.standby.muted = usePlayer.getState().muted
      engine.setDeckRate(engine.standby, useSettings.getState().speed)
    })
    .catch(() => { if (preloadedId === nextTrack.id) preloadedId = '' })
}

/**
 * Overlapping handover to `track` on the standby deck.
 * Returns false when the incoming stream cannot start, so the caller
 * can fall back to a normal load. True also when superseded mid-flight.
 */
async function transitionTo(track: Track, fadeSec: number): Promise<boolean> {
  const seq = ++loadSeq
  transitioning = true
  const outgoing = engine.audio
  const incoming = engine.standby
  try {
    if (preloadedId !== track.id || !incoming.src) {
      const { url, offline } = await resolveTrackUrl(
        track, false, QUALITY_KBPS[useSettings.getState().audioQuality],
      )
      if (seq !== loadSeq) {
        if (offline) URL.revokeObjectURL(url)
        return true
      }
      setDeckSrc(incoming, url, offline)
    }
    // A preview-length incoming stream must never crossfade in.
    if (incoming.readyState >= 1 && isPreviewStream(incoming.duration, track.duration)) {
      transitioning = false
      return false
    }
    try { incoming.currentTime = 0 } catch { /* fresh resource */ }
    engine.setDeckVolume(incoming, 0)
    incoming.muted = usePlayer.getState().muted
    engine.setDeckRate(incoming, useSettings.getState().speed)
    await playWithTimeout(incoming)
  } catch {
    transitioning = false
    return false
  }
  if (seq !== loadSeq) {
    incoming.pause()
    transitioning = false
    return true
  }
  engine.swap()
  loadedTrackId = track.id
  loadInFlight = false
  preloadedId = ''
  plannedForId = ''
  usePlayer.setState({
    current: track, playing: true, buffering: false,
    progress: 0, resumeAt: 0, duration: peekResolvedDuration(track.id, track) || track.duration || 0,
  })
  updateMediaSession(track)
  deferAfterPlay(track)
  const targetVolume = usePlayer.getState().volume
  if (fadeSec > 0) {
    crossfadeRamps(outgoing, incoming, targetVolume, fadeSec * 1000, () => {
      outgoing.pause()
      transitioning = false
      preloadNext()
    })
  } else {
    outgoing.pause()
    engine.setVolume(targetVolume)
    transitioning = false
    preloadNext()
  }
  return true
}

function waitForMetadata(): Promise<void> {
  if (engine.audio.readyState >= 1) return Promise.resolve()
  return new Promise((resolve) => {
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      engine.audio.removeEventListener('loadedmetadata', done)
      engine.audio.removeEventListener('canplay', done)
      resolve()
    }
    const timer = setTimeout(done, 700) // never block playback on metadata; preview guard also runs on loadedmetadata
    engine.audio.addEventListener('loadedmetadata', done)
    engine.audio.addEventListener('canplay', done)
  })
}

async function loadAndPlay(track: Track, retried: boolean | number = false, startAt = 0): Promise<void> {
  if (!track?.id) return
  const attempt = retried === true ? 1 : retried === false ? 0 : retried
  const { crossfadeSec: crossfade, gapless } = useSettings.getState()
  const state = usePlayer.getState()
  // Blend into the next song while this one still plays (not on
  // resume/retry, and never into the same track).
  if (
    attempt === 0 && startAt === 0 && state.playing && state.current &&
    state.current.id !== track.id && engine.audio.src && !engine.audio.paused &&
    (crossfade > 0 || (gapless && preloadedId === track.id && engine.standby.src))
  ) {
    if (await transitionTo(track, crossfade)) return
    // Incoming stream failed to start — normal load below takes over.
  }
  const seq = ++loadSeq
  cancelFade()
  transitioning = false
  loadInFlight = true
  engine.pauseAll() // stop the old track painting progress onto the new one
  usePlayer.setState({
    current: track,
    buffering: true,
    playing: false,
    progress: startAt,
    resumeAt: startAt,
    duration: peekResolvedDuration(track.id, track) || track.duration || 0,
  })
  if (attempt === 0) {
    // A long load must say something — silent buffering reads as broken.
    clearSlowLoadTimer()
    slowLoadTimer = setTimeout(() => {
      const s = usePlayer.getState()
      if (s.buffering && s.current?.id === track.id) {
        useUi.getState().toast('Slow connection — still loading…')
      }
    }, 9000)
  }
  try {
    // Chosen quality for the first tries; last retry falls back to the
    // original (320 kbps) URL in case a quality variant is missing.
    const kbps = attempt < 2 ? QUALITY_KBPS[useSettings.getState().audioQuality] : undefined
    const { url, offline } = await resolveTrackUrl(track, attempt > 0, kbps)
    if (seq !== loadSeq) {
      if (offline) URL.revokeObjectURL(url)
      return
    }
    setDeckSrc(engine.audio, url, offline)
    loadedTrackId = track.id
    const learned = peekResolvedDuration(track.id, track)
    if (learned && learned !== track.duration) {
      const { queue, index } = usePlayer.getState()
      usePlayer.setState({
        duration: learned,
        current: { ...track, duration: learned },
        queue: queue[index]?.id === track.id
          ? queue.map((q, i) => (i === index ? { ...q, duration: learned } : q))
          : queue,
      })
    }
    engine.setRate(useSettings.getState().speed)
    engine.setVolume(usePlayer.getState().volume)
    engine.setMuted(usePlayer.getState().muted)
    await waitForMetadata()
    if (seq !== loadSeq) return
    // Last line of defence (stale cached/offline preview, wrong
    // stream): preview-length audio for a full/unknown song is
    // blocked before it becomes audible, never played as the song.
    if (isPreviewStream(engine.audio.duration, peekResolvedDuration(track.id, track) || track.duration)) {
      throw new Error('Full song unavailable')
    }
    if (startAt > 0) engine.seek(startAt)
    await playWithTimeout(engine.audio)
    if (seq !== loadSeq) return
    loadInFlight = false
    clearSlowLoadTimer()
      endedGuardKey = ''
    usePlayer.setState({ playing: true, buffering: false, progress: engine.audio.currentTime })
    updateMediaSession(track)
    deferAfterPlay(track)
    // Background-store this song's audio (bounded, Data-Saver aware)
    // so a later download/replay needs zero Cloudflare API calls.
    // Delayed + low priority: never competes with playback start.
    if (!offline) {
      const playedId = track.id
      const playedUrl = url
      setTimeout(() => {
        void cachePlayedAudio(playedId, playedUrl, {
          dataSaver: useSettings.getState().dataSaver,
        })
      }, 4000)
    }
  } catch (err) {
    if (seq !== loadSeq) return
    loadInFlight = false
    // A timed-out play() may still start late underneath the retry /
    // failure state — silence both decks before deciding what's next.
    engine.pauseAll()
    // play() interrupted by a pause/new load (rapid clicking) rejects
    // with AbortError — not a stream failure, never retry/toast for it.
    if (err instanceof Error && err.name === 'AbortError') {
      clearSlowLoadTimer()
      usePlayer.setState({ playing: false, buffering: false })
      return
    }
    const fullUnavailable = err instanceof Error && err.message === 'Full song unavailable'
    if (fullUnavailable) {
      // Remember for NEXT navigation (listings hide it then), but
      // never purge the queue or reshuffle the page mid-view.
      markUnresolvable(track)
    }
    // Expired/broken stream: refetch a fresh URL up to twice with a
    // short backoff before giving up on this track. A full-song
    // miss already tried every query variant; retrying only burns
    // API quota, so it goes straight to skip/toast.
    if (!fullUnavailable && attempt < 2) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
      if (seq !== loadSeq) return
      return loadAndPlay(track, attempt + 1, startAt)
    }
    clearSlowLoadTimer()
    // NEVER auto-skip (Krishna): stay on this song, honest toast +
    // Retry. Only user next/prev or genuine track end advances.
      usePlayer.setState({ playing: false, buffering: false })
    useUi.getState().toast(
      navigator.onLine === false
        ? 'You are offline. Check your connection.'
        : fullUnavailable ? 'Full song unavailable' : 'Could not play this track.',
      {
        actionLabel: 'Retry',
        onAction: () => void loadAndPlay(track, false, startAt),
      },
    )
  }
}

function updateMediaSession(track: Track) {
  if (!('mediaSession' in navigator)) return
  try {
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: creditLine(track),
    album: 'VIBEIFY',
    artwork: track.artwork
      ? [250, 500].map((size) => ({
          src: hiResArtwork(track.artwork, size) || track.artwork,
          sizes: `${size}x${size}`,
          type: /\.png(?:[?#]|$)/i.test(track.artwork)
            ? 'image/png'
            : /\.webp(?:[?#]|$)/i.test(track.artwork)
              ? 'image/webp'
              : 'image/jpeg',
        }))
      : [],
  })
  const s = usePlayer.getState()
  navigator.mediaSession.setActionHandler('play', () => void s.toggle())
  navigator.mediaSession.setActionHandler('pause', () => void s.toggle())
  navigator.mediaSession.setActionHandler('nexttrack', () => void s.next())
  navigator.mediaSession.setActionHandler('previoustrack', () => void s.prev())
  navigator.mediaSession.setActionHandler('seekto', (e) => {
    if (e.seekTime != null) s.seek(e.seekTime)
  })
  navigator.mediaSession.setActionHandler('seekbackward', (e) =>
    s.seek(Math.max(0, usePlayer.getState().progress - (e.seekOffset || 10))),
  )
  navigator.mediaSession.setActionHandler('seekforward', (e) =>
    s.seek(usePlayer.getState().progress + (e.seekOffset || 10)),
  )
  navigator.mediaSession.setActionHandler('stop', () => {
    engine.pause()
    usePlayer.setState({ playing: false })
  })
  navigator.mediaSession.playbackState = 'playing'
  } catch {
    /* media session is progressive enhancement */
  }
}

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => ({
      queue: [],
      index: -1,
      current: null,
      playing: false,
      buffering: false,
      progress: 0,
      duration: 0,
      resumeAt: 0,
      volume: 0.9,
      muted: false,
      shuffle: false,
      repeat: 'off',
      expanded: false,
      lyricsOpen: false,
      queueOpen: false,
      sessionLabel: null,
      history: [],

      playQueue: async (tracks, startIndex = 0, shuffle = false) => {
        const sanitized = hideUnplayable(sanitizeTracks(tracks))
        if (!sanitized.length) return
        sessionSeq += 1 // manual play cancels any pending radio/DJ start
        const rawStart = Number.isInteger(startIndex)
          ? Math.min(sanitized.length - 1, Math.max(0, startIndex))
          : 0
        // Queue never holds the same song twice (variants included).
        const clean = dedupe(sanitized)
        const start = Math.max(0, clean.findIndex((t) => sameSong(t, sanitized[rawStart])))
        let queue = clean
        if (shuffle) {
          // Fisher-Yates: sort(() => Math.random() - 0.5) is biased.
          const rest = clean.filter((_, i) => i !== start)
          for (let i = rest.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1))
            ;[rest[i], rest[j]] = [rest[j], rest[i]]
          }
          queue = [clean[start], ...rest]
        }
        const index = shuffle ? 0 : start
        set({ queue, index, history: [], shuffle: shuffle || get().shuffle, sessionLabel: null })
        await loadAndPlay(queue[index])
      },

      playTrack: async (track, queue) => {
        const cleanTrack = sanitizeTrack(track)
        if (!cleanTrack || hidePreviewOnly([cleanTrack]).length === 0) return
        sessionSeq += 1 // manual play cancels any pending radio/DJ start
        const cleanQueue = dedupe(hideUnplayable(sanitizeTracks(queue)))
        const q = cleanQueue.length ? cleanQueue : [cleanTrack]
        let index = q.findIndex((t) => sameSong(t, cleanTrack))
        if (index < 0) { q.unshift(cleanTrack); index = 0 }
        set({ queue: q, index, history: [], sessionLabel: null })
        await loadAndPlay(q[index])
      },

      toggle: async () => {
        const { current, playing, buffering, resumeAt, progress } = get()
        if (!current) return
        sessionSeq += 1 // manual control cancels a pending auto-next/ad wait
        if (!playing && (buffering || loadInFlight || transitioning)) {
          // A new track is still loading and the deck may still hold
          // the previous song's src — resuming would play the old song
          // under the new title. Cancel the pending load instead.
          loadSeq += 1
          loadInFlight = false
          transitioning = false
          cancelFade()
          clearSlowLoadTimer()
          engine.pauseAll()
          engine.setVolume(get().volume)
          set({ playing: false, buffering: false })
          return
        }
        if (playing) {
          if (transitioning) loadSeq += 1 // stop in-flight crossfade reviving playback
          cancelFade()
          transitioning = false
          engine.pauseAll()
          engine.setVolume(get().volume)
          set({ playing: false, resumeAt: engine.audio.currentTime, progress: engine.audio.currentTime })
        } else {
          try {
            if (!engine.audio.src || loadedTrackId !== current.id) {
              // First play after a reload (or deck holds a stale src
              // from a cancelled load): load this track, seek back to
              // the saved position.
              const startAt = Math.max(resumeAt, progress)
              const dur = current.duration || get().duration
              await loadAndPlay(current, false, dur && startAt >= dur - 2 ? 0 : startAt)
            } else {
              await playWithTimeout(engine.audio)
              set({ playing: true, buffering: false })
            }
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') {
              set({ playing: false, buffering: false })
              return
            }
            await loadAndPlay(current, true, Math.max(resumeAt, progress))
          }
        }
      },

      next: async (auto = false) => {
        if (!get().queue.length) return
        // Manual next supersedes any pending auto-next (ad break /
        // similar fetch); auto-next captures the session and bails
        // after every await if the user started something meanwhile,
        // so it can never hijack the track they just chose.
        if (!auto) sessionSeq += 1
        const seq = sessionSeq
        const { repeat, current } = get()
        if (auto && repeat === 'one' && current) {
          engine.seek(0)
          await playWithTimeout(engine.audio).catch(() => loadAndPlay(current, true))
          if (seq !== sessionSeq) return
          set({ playing: true, progress: 0, resumeAt: 0 })
          useStats.getState().recordPlay(current)
          recordGlobalPlay(current)
          return
        }
        if (auto) {
          // Spotify-style ad break between songs (admin ad-free,
          // Daily One Ad mode uses its own once-a-day break instead).
          const cfg = useSiteConfig.getState()
          const auth = useAuth.getState()
          if (
            cfg.adsEnabled && cfg.adsAdBreak && !cfg.dailyOneAd && !auth.loading &&
            !isAdminUser(auth.user)
          ) {
            set({ playing: false })
            await maybeAdBreak(cfg.adBreakEverySongs)
            if (seq !== sessionSeq) return // user took over during the break
          }
        }
        // Re-read: queue/index may have changed while awaiting above.
        const { queue, index, shuffle, history } = get()
        if (!queue.length) return
        let nextIndex: number
        if (shuffle && queue.length > 1) {
          // The pick was planned early so it could preload gaplessly.
          nextIndex = plannedNextIndex()
          plannedForId = ''
        } else {
          nextIndex = index + 1
        }
        if (nextIndex >= queue.length) {
          if (repeat === 'all' || !auto) nextIndex = 0
          else if (useSettings.getState().autoplaySimilar && current && !autoplayFetching) {
            // Autoplay similar: queue ended — fetch more like this and go on.
            autoplayFetching = true
            set({ buffering: true })
            try {
              const heard = [...queue, ...history]
              const fetched = await (await loadRadio()).similarTracks(current, queue, 15)
              if (seq !== sessionSeq) return // superseded while fetching
              const more = dedupe(fetched)
                .filter((t) => !heard.some((h) => sameSong(h, t)))
              if (more.length) {
                const extended = [...get().queue, ...more]
                set({ queue: extended, index: extended.length - more.length, history: [...get().history.slice(-30), current] })
                useUi.getState().toast(`Autoplay · more like ${leadArtist(current)}`)
                await loadAndPlay(more[0])
                return
              }
            } catch {
              /* fall through to stop */
            } finally {
              autoplayFetching = false
              // Only clear buffering if still ours — a track the user
              // started meanwhile owns the buffering flag now.
              if (seq === sessionSeq) set({ buffering: false })
            }
            if (seq !== sessionSeq) return
            set({ playing: false, buffering: false })
            return
          } else {
            set({ playing: false, buffering: false })
            return
          }
        }
        if (current) set({ history: [...history.slice(-30), current] })
        set({ index: nextIndex })
        await loadAndPlay(queue[nextIndex])
      },

      prev: async () => {
        sessionSeq += 1 // manual control cancels a pending auto-next/ad wait
        const { queue, index, history, progress, current } = get()
        if (!current && !queue.length) return
        if (progress > 3 && current) {
          engine.seek(0)
          set({ progress: 0, resumeAt: 0 })
          return
        }
        const previous = history[history.length - 1]
        if (previous) {
          set({ history: history.slice(0, -1) })
          const qi = queue.findIndex((t) => t.id === previous.id)
          if (qi >= 0) set({ index: qi })
          await loadAndPlay(previous)
          return
        }
        const prevIndex = prevQueueIndex(queue.length, index)
        if (queue[prevIndex]) {
          set({ index: prevIndex })
          await loadAndPlay(queue[prevIndex])
        }
      },

      seek: (seconds) => {
        if (!Number.isFinite(seconds)) return
        const dur = get().duration || engine.audio.duration
        const clamped = clampSeek(seconds, dur)
        if (engine.audio.src) engine.seek(clamped)
        set({ progress: clamped, resumeAt: clamped })
      },
      setVolume: (v) => {
        if (!Number.isFinite(v)) return
        v = Math.min(1, Math.max(0, v))
        cancelFade()
        if (transitioning) {
          engine.standby.pause()
          transitioning = false
          preloadNext()
        }
        engine.setVolume(v)
        if (v > 0) lastAudibleVolume = v
        set({ volume: v, muted: v === 0 ? get().muted : false })
        if (v > 0) engine.setMuted(false)
      },
      toggleMute: () => {
        const muted = !get().muted
        engine.setMuted(muted)
        // Unmuting at volume 0 must restore sound, not stay silent:
        // bring back the last audible level the user chose.
        if (!muted && get().volume === 0) {
          engine.setVolume(lastAudibleVolume)
          set({ muted, volume: lastAudibleVolume })
          return
        }
        set({ muted })
      },
      toggleShuffle: () => {
        const shuffle = !get().shuffle
        plannedForId = ''
        preloadedId = ''
        set({ shuffle })
        preloadNext()
        useUi.getState().toast(shuffle ? 'Shuffle on' : 'Shuffle off')
      },
      cycleRepeat: () => {
        const order: RepeatMode[] = ['off', 'all', 'one']
        const repeat = order[(order.indexOf(get().repeat) + 1) % 3]
        set({ repeat })
        preloadNext()
        useUi.getState().toast(
          repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one',
        )
      },
      addToQueue: (t) => {
        const clean = sanitizeTrack(t)
        if (!clean) return
        if (get().queue.some((q) => sameSong(q, clean))) {
          useUi.getState().toast('Already in queue')
          return
        }
        set((s) => ({
          queue: [...s.queue, clean],
          index: s.index < 0 ? 0 : s.index,
          current: s.current ?? clean,
          duration: s.current ? s.duration : clean.duration || 0,
        }))
        useUi.getState().toast('Added to queue')
      },
      playNext: (t) => {
        const clean = sanitizeTrack(t)
        if (!clean) return
        if (get().queue.some((q) => sameSong(q, clean))) {
          useUi.getState().toast('Already in queue')
          return
        }
        set((s) => {
          const queue = [...s.queue]
          queue.splice(Math.max(0, s.index + 1), 0, clean)
          return {
            queue,
            index: s.index < 0 ? 0 : s.index,
            current: s.current ?? clean,
            duration: s.current ? s.duration : clean.duration || 0,
          }
        })
        useUi.getState().toast('Playing next')
      },
      removeFromQueue: (i) =>
        set((s) => {
          if (!Number.isInteger(i) || i < 0 || i >= s.queue.length) return s
          const queue = s.queue.filter((_, x) => x !== i)
          // Removing the current track: playback continues, index now
          // points at the following track (clamped); empty queue resets.
          // Removing the playing track: it keeps playing, so index
          // steps back one — next() then lands on the following track
          // instead of skipping it.
          const index = !queue.length
            ? -1
            : i <= s.index
              ? Math.max(-1, s.index - 1)
              : s.index
          return { queue, index }
        }),
      reorderQueue: (from, to) =>
        set((s) => {
          if (
            !Number.isInteger(from) || !Number.isInteger(to) ||
            from < 0 || to < 0 || from >= s.queue.length || to >= s.queue.length ||
            from === to
          ) return s
          const queue = [...s.queue]
          const [moved] = queue.splice(from, 1)
          queue.splice(to, 0, moved)
          let index = s.index
          if (from === index) index = to
          else if (from < index && to >= index) index -= 1
          else if (from > index && to <= index) index += 1
          return { queue, index }
        }),
      jumpTo: async (i) => {
        sessionSeq += 1 // manual control cancels a pending auto-next/ad wait
        const { queue, current, history } = get()
        if (!Number.isInteger(i) || !queue[i]) return
        if (current) set({ history: [...history.slice(-30), current] })
        // Reset seek UI now, not when the stream arrives.
        set({ index: i, current: queue[i], progress: 0, resumeAt: 0, duration: queue[i].duration || 0 })
        await loadAndPlay(queue[i])
      },
      setSpeed: (rate) => {
        if (!Number.isFinite(rate) || rate <= 0) return
        useSettings.getState().setSpeed(rate)
        engine.setRate(rate)
        useUi.getState().toast(rate === 1 ? 'Speed: Normal' : `Speed: ${rate}×`)
      },
      startRadio: async (seed) => {
        const seq = ++sessionSeq
        useUi.getState().toast(`Starting ${leadArtist(seed)} radio…`)
        try {
          const queue = dedupe(await (await loadRadio()).radioFromTrack(seed))
          if (seq !== sessionSeq) return // superseded while fetching
          if (queue.length < 2) throw new Error('empty')
          set({ queue, index: 0, history: [], sessionLabel: `Radio · ${cleanTitle(seed.title)}` })
          await loadAndPlay(queue[0])
          if (seq === sessionSeq) useUi.getState().toast(`Radio · ${cleanTitle(seed.title)}`)
        } catch {
          if (seq === sessionSeq) useUi.getState().toast('Could not start radio. Try again.')
        }
      },
      startArtistRadio: async (name) => {
        const seq = ++sessionSeq
        useUi.getState().toast(`Starting ${name} radio…`)
        try {
          const queue = dedupe(await (await loadRadio()).radioFromArtist(name))
          if (seq !== sessionSeq) return // superseded while fetching
          if (!queue.length) throw new Error('empty')
          set({ queue, index: 0, history: [], sessionLabel: `Radio · ${name}` })
          await loadAndPlay(queue[0])
          if (seq === sessionSeq) useUi.getState().toast(`Radio · ${name}`)
        } catch {
          if (seq === sessionSeq) useUi.getState().toast('Could not start radio. Try again.')
        }
      },
      startAiDj: async (mood) => {
        const seq = ++sessionSeq
        useUi.getState().toast('AI DJ is building your set…')
        try {
          const mix = await (await loadDj()).buildAiDjMix(mood)
          if (seq !== sessionSeq) return // superseded while building
          set({ queue: dedupe(mix.tracks), index: 0, history: [], sessionLabel: `AI DJ · ${mix.mood.label}` })
          await loadAndPlay(dedupe(mix.tracks)[0])
          if (seq === sessionSeq) useUi.getState().toast(mix.note)
        } catch (err) {
          if (seq === sessionSeq)
            useUi.getState().toast(err instanceof Error ? err.message : 'AI DJ could not start. Try again.')
        }
      },
      clearQueue: () => {
        const { queue, index, current } = get()
        if (!queue.length) return
        if (current && queue[index]) {
          set({ queue: [queue[index]], index: 0, history: [] })
        } else {
          set({ queue: [], index: -1, history: [] })
        }
        useUi.getState().toast('Queue cleared')
      },
      saveQueueAsPlaylist: () => {
        const { queue } = get()
        if (!queue.length) return
        const name = `Queue · ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
        const p = useLibrary.getState().createPlaylistWithTracks(name, queue, 'Saved from your queue')
        useUi.getState().toast(`Saved as “${p.name}”`)
      },
      setExpanded: (v) => set(v ? { expanded: true } : { expanded: false, lyricsOpen: false }),
      setLyricsOpen: (v) => set({ lyricsOpen: v }),
      setQueueOpen: (v) => set({ queueOpen: v }),
    }),
    {
      name: 'vibeify-player',
      // Throttled like the library: play/pause/queue edits coalesce
      // instead of serialising the queue inside the click handler.
      storage: safeJSONStorage({ throttleMs: 1000 }),
      partialize: (s) => ({
        volume: s.volume,
        shuffle: s.shuffle,
        repeat: s.repeat,
        current: s.current,
        queue: s.queue,
        index: s.index,
        resumeAt: s.resumeAt,
        duration: s.duration,
      }) as PlayerState,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<PlayerState>
        const rawQueue = sanitizeTracks(p.queue)
        const queue = dedupe(rawQueue)
        const saved = Number.isInteger(p.index) ? rawQueue[p.index as number] : undefined
        const index = saved
          ? Math.max(0, queue.findIndex((t) => sameSong(t, saved)))
          : queue.length ? 0 : -1
        return {
          ...current,
          volume: Number.isFinite(p.volume) ? Math.min(1, Math.max(0, p.volume as number)) : current.volume,
          shuffle: typeof p.shuffle === 'boolean' ? p.shuffle : current.shuffle,
          repeat: p.repeat === 'all' || p.repeat === 'one' || p.repeat === 'off' ? p.repeat : 'off',
          current: sanitizeTrack(p.current),
          queue,
          index,
          resumeAt: Number.isFinite(p.resumeAt) && (p.resumeAt as number) >= 0 ? (p.resumeAt as number) : 0,
          duration: Number.isFinite(p.duration) && (p.duration as number) >= 0 ? (p.duration as number) : 0,
          playing: false,
          buffering: false,
        }
      },
      onRehydrateStorage: () => (state) => {
        if (state && state.volume > 0) lastAudibleVolume = state.volume
        if (!state?.current) return
        // Show saved position + metadata duration immediately, before
        // any stream loads — never 0:00 / 0:00 for a restored track.
        const dur = state.current.duration || state.duration || 0
        const pos = dur && state.resumeAt >= dur - 2 ? 0 : state.resumeAt || 0
        // Mutate directly: this can run synchronously during store
        // creation, before `usePlayer` itself is assigned.
        state.progress = pos
        state.resumeAt = pos
        state.duration = dur
        state.playing = false
        setTimeout(() => usePlayer.setState({ progress: pos, resumeAt: pos, duration: dur, playing: false }), 0)
      },
    },
  ),
)

// Wire audio element events into the store (once, both decks).
// Only the active deck drives state — the standby deck may be
// preloading or fading out the previous song underneath.
function onActiveDeck(type: string, handler: () => void) {
  for (const deck of [engine.audio, engine.standby]) {
    deck.addEventListener(type, () => {
      if (deck === engine.audio) handler()
    })
  }
}

let lastResumeSave = 0
// Listening-time accumulation: delta between ticks, flushed in chunks.
let lastTickAt = 0
let pendingSeconds = 0
let pendingTrack: Track | null = null
function flushStats() {
  if (pendingTrack && pendingSeconds >= 1) {
    useStats.getState().recordSeconds(pendingTrack, Math.round(pendingSeconds))
  }
  pendingSeconds = 0
}
onActiveDeck('timeupdate', () => {
  if (loadInFlight) return // previous track's clock, not this one's
  const t = engine.audio.currentTime
  const now = performance.now()
  const { current, playing } = usePlayer.getState()
  if (playing && current && lastTickAt) {
    const delta = (now - lastTickAt) / 1000
    if (delta > 0 && delta < 2) {
      if (pendingTrack && pendingTrack.id !== current.id) flushStats()
      pendingTrack = current
      pendingSeconds += delta
      if (pendingSeconds >= 5) flushStats()
    }
  }
  lastTickAt = now
  // Persist position every ~5s (partialize write).
  if (Math.abs(t - lastResumeSave) >= 5) {
    lastResumeSave = t
    usePlayer.setState({ resumeAt: t })
    // Lock-screen / OS scrubber position.
    try {
      const d = engine.audio.duration
      if ('mediaSession' in navigator && Number.isFinite(d) && d > 0) {
        navigator.mediaSession.setPositionState({
          duration: d,
          position: Math.min(t, d),
          playbackRate: engine.audio.playbackRate,
        })
      }
    } catch { /* progressive enhancement */ }
  }
  // Warm next track in the last 30s too (covers queue edits mid-song).
  const dur = engine.audio.duration
  if (playing && Number.isFinite(dur) && dur - t < 30) preloadNext()
  // Crossfade starts before the song ends so the two overlap;
  // gapless swaps in the final moments. Ad breaks keep the
  // plain 'ended' path.
  if (playing && current && !transitioning && !loadInFlight && Number.isFinite(dur) && dur > 0) {
    const { crossfadeSec, gapless } = useSettings.getState()
    const lead = crossfadeSec > 0 ? crossfadeSec : gapless ? 0.18 : 0
    const remaining = dur - t
    const st = usePlayer.getState()
    if (
      lead > 0 && remaining <= lead && remaining > 0.02 &&
      st.repeat !== 'one' && !adBreakPending()
    ) {
      const ni = plannedNextIndex()
      const nt = ni >= 0 ? st.queue[ni] : undefined
      if (nt && nt.id !== current.id && preloadedId === nt.id && engine.standby.readyState >= 2) {
        plannedForId = ''
        usePlayer.setState({
          index: ni,
          history: [...st.history.slice(-30), current],
        })
        void loadAndPlay(nt)
      }
    }
  }
})
// Smooth progress via rAF (timeupdate alone ticks too coarsely).
// The loop only runs while playing — no perpetual rAF when paused.
let progressRaf = 0
let lastProgressCheck = 0
function progressLoop(now = 0) {
  const { playing, progress } = usePlayer.getState()
  if (!playing) {
    progressRaf = 0
    return
  }
  // Progress state only changes ~1x/sec; checking 60x/sec wasted main-
  // thread time on phones. 4 checks/sec keeps the bar smooth (the seek
  // slider interpolates via CSS) at a fraction of the cost.
  if (now - lastProgressCheck >= 250) {
    lastProgressCheck = now
    if (!loadInFlight && engine.audio.src) {
      const t = engine.audio.currentTime
      if (Math.abs(t - progress) > 0.9) usePlayer.setState({ progress: t })
    }
  }
  progressRaf = requestAnimationFrame(progressLoop)
}
usePlayer.subscribe((s, prev) => {
  if (s.playing && !prev.playing && !progressRaf) progressRaf = requestAnimationFrame(progressLoop)
})

/**
 * Smart Queue: instead of waiting for the queue to run dry, top it up
 * with similar songs when two or fewer remain, so playback never stops
 * and Up Next always shows what is coming. Radio/AI DJ sessions
 * drive their own queues and are left alone; repeat-all needs no help.
 */
let smartTopUpFor = ''
usePlayer.subscribe((s, prev) => {
  if (!s.current || s.current.id === prev.current?.id) return
  const remaining = s.queue.length - 1 - s.index
  if (
    remaining > 2 || remaining < 0 || s.sessionLabel || s.repeat === 'all' ||
    autoplayFetching || !useSettings.getState().autoplaySimilar
  ) return
  const stamp = `${s.current.id}:${s.queue.length}`
  if (smartTopUpFor === stamp) return
  smartTopUpFor = stamp
  autoplayFetching = true
  const seed = s.current
  void loadRadio().then((m) => m.similarTracks(seed, s.queue, 10))
    .then((fetched) => {
      const now = usePlayer.getState()
      // Queue was replaced meanwhile — do not graft songs onto it.
      if (now.sessionLabel || !now.queue.some((t) => t.id === seed.id)) return
      const heard = [...now.queue, ...now.history]
      const more = dedupe(fetched).filter((t) => !heard.some((h) => sameSong(h, t)))
      if (more.length) usePlayer.setState({ queue: [...now.queue, ...more] })
    })
    .catch(() => { /* queue-end autoplay remains the fallback */ })
    .finally(() => { autoplayFetching = false })
})
// Apply persisted speed now and whenever it changes in settings.
engine.setRate(useSettings.getState().speed)
useSettings.subscribe((s, prev) => {
  if (s.speed !== prev.speed) engine.setRate(s.speed)
  if (s.audioQuality !== prev.audioQuality) void reloadAtQuality()
  if ((s.gapless && !prev.gapless) || (s.crossfadeSec > 0 && prev.crossfadeSec === 0)) preloadNext()
})

/**
 * Quality changed in settings: reload the current stream at the new
 * bitrate from the exact same position, preserving play/pause state.
 * No track loaded (or a load already in flight) → next track picks it up.
 */
async function reloadAtQuality(): Promise<void> {
  const { current, playing } = usePlayer.getState()
  // The standby preload was fetched at the old quality: invalidate it
  // and re-preload at the new one (unless it is mid-crossfade, in
  // which case the fade's completion preloads at the new quality).
  if (!transitioning) {
    preloadedId = ''
    engine.standby.pause()
    const staleBlob = deckObjectUrls.get(engine.standby)
    if (staleBlob) {
      URL.revokeObjectURL(staleBlob)
      deckObjectUrls.delete(engine.standby)
    }
    engine.standby.removeAttribute('src')
    engine.standby.load()
  }
  // Playing a saved offline copy: quality does not apply to the blob,
  // and swapping it for a network stream would break offline playback.
  // Leave it untouched; only the standby re-preload above applies.
  const onOfflineBlob =
    deckObjectUrls.has(engine.audio) || engine.audio.src.startsWith('blob:')
  if (!current || !engine.audio.src || loadInFlight || onOfflineBlob) {
    preloadNext()
    return
  }
  const seq = ++loadSeq
  const pos = engine.audio.currentTime
  const wasPlaying = playing && !engine.audio.paused
  cancelFade()
  transitioning = false
  engine.standby.pause() // stop any outgoing crossfade deck
  loadInFlight = true
  usePlayer.setState({ buffering: true })
  try {
    const url = await getStreamUrl(current.id, false, QUALITY_KBPS[useSettings.getState().audioQuality], 1, 6000, false, 'playback', current)
    if (seq !== loadSeq) return
    setDeckSrc(engine.audio, url, false)
    engine.setRate(useSettings.getState().speed)
    engine.setVolume(usePlayer.getState().volume)
    engine.setMuted(usePlayer.getState().muted)
    await waitForMetadata()
    if (seq !== loadSeq) return
    engine.seek(pos)
    if (wasPlaying) await playWithTimeout(engine.audio)
    if (seq !== loadSeq) return
    loadInFlight = false
    usePlayer.setState({ buffering: false, playing: wasPlaying, progress: pos, resumeAt: pos })
    preloadNext() // standby was invalidated above; refill at new quality
  } catch {
    if (seq !== loadSeq) return
    loadInFlight = false
    // New-quality stream failed — recover with the original URL in place.
    void loadAndPlay(current, 2, pos)
  }
}
const syncStreamDuration = () => {
  const d = engine.audio.duration
  if (!Number.isFinite(d) || d <= 0) return
  // Real stream duration wins over catalog metadata, and is written
  // back onto current + queue so list and player never disagree.
  // Exception: a 30s preview fallback must not overwrite a known
  // full-song duration on the track/queue (cards would flip to 0:30);
  // the player/seek bar still use the honest stream length.
  const { current, queue, index } = usePlayer.getState()
  const rounded = Math.round(d)
  const previewOnly = isPreviewDuration(rounded) && (current?.duration || 0) >= 60
  usePlayer.setState({
    duration: d,
    current: current && !previewOnly ? { ...current, duration: rounded } : current,
    queue:
      current && !previewOnly && queue[index]?.id === current.id
        ? queue.map((q, i) => (i === index ? { ...q, duration: rounded } : q))
        : queue,
  })
}
onActiveDeck('loadedmetadata', () => {
  syncStreamDuration()
  // Preview guard if metadata arrived after play started (short
  // metadata wait): stop in place, never skip to next.
  const { current, playing } = usePlayer.getState()
  if (current && playing && isPreviewStream(engine.audio.duration, peekResolvedDuration(current.id, current) || current.duration)) {
    engine.pauseAll()
    markUnresolvable(current)
    usePlayer.setState({ playing: false, buffering: false })
    useUi.getState().toast('Full song unavailable', {
      actionLabel: 'Retry',
      onAction: () => void loadAndPlay(current, false, 0),
    })
  }
})
onActiveDeck('durationchange', syncStreamDuration)
// Mid-song stall watchdog: 'waiting'/'stalled' with no recovery and
// no error event used to spin the buffering indicator forever. If the
// clock has not moved for 15s while supposedly playing, reload the
// stream in place (loadAndPlay caps retries, then toasts/skips).
let stallTimer: ReturnType<typeof setTimeout> | null = null
function clearStallTimer() {
  if (stallTimer) clearTimeout(stallTimer)
  stallTimer = null
}
function armStallWatchdog() {
  if (loadInFlight || stallTimer) return
  const trackId = usePlayer.getState().current?.id
  const at = engine.audio.currentTime
  stallTimer = setTimeout(() => {
    stallTimer = null
    const s = usePlayer.getState()
    if (
      s.playing && s.buffering && !loadInFlight && s.current &&
      s.current.id === trackId && !engine.audio.paused &&
      Math.abs(engine.audio.currentTime - at) < 0.5
    ) {
      void loadAndPlay(s.current, true, s.progress)
    }
  }, 15000)
}
onActiveDeck('waiting', () => {
  if (!engine.audio.paused) {
    usePlayer.setState({ buffering: true })
    armStallWatchdog()
  }
})
onActiveDeck('stalled', () => {
  if (usePlayer.getState().playing) {
    usePlayer.setState({ buffering: true })
    armStallWatchdog()
  }
})
onActiveDeck('canplay', () => { clearStallTimer(); usePlayer.setState({ buffering: false }) })
onActiveDeck('playing', () => {
  clearStallTimer()
  usePlayer.setState({ buffering: false, playing: true })
})
onActiveDeck('pause', () => {
  clearStallTimer()
  if (loadInFlight) {
    // pauseAll() at the start of a load: buffering belongs to the load.
    usePlayer.setState({ playing: false })
    return
  }
  if (engine.audio.ended) {
    usePlayer.setState({ playing: false, buffering: false })
    return
  }
  const t = engine.audio.currentTime
  lastResumeSave = t
  usePlayer.setState({ playing: false, buffering: false, progress: t, resumeAt: t })
})
// Save position when the tab/app is closed or backgrounded.
const savePosition = () => {
  flushStats()
  const { current } = usePlayer.getState()
  if (current && engine.audio.src && !loadInFlight) {
    usePlayer.setState({ resumeAt: engine.audio.currentTime })
  }
}
window.addEventListener('pagehide', savePosition)
// Network recovery: if playback stalled while offline, reload the
// stream in place the moment connectivity returns instead of waiting
// for the 15s stall watchdog.
window.addEventListener('online', () => {
  const s = usePlayer.getState()
  if (s.playing && s.buffering && s.current && !loadInFlight) {
    void loadAndPlay(s.current, true, s.progress)
  }
})
window.addEventListener('beforeunload', savePosition)
onActiveDeck('ended', () => {
  clearStallTimer()
  const s = usePlayer.getState()
  if (!s.current) return
  // Genuine end only, exactly once per loaded stream: duplicate
  // 'ended' events must not chain-skip through the queue.
  const key = `${loadedTrackId}:${engine.audio.src}`
  if (!shouldAdvanceOnEnded({
    guardKey: key, lastGuardKey: endedGuardKey,
    duration: engine.audio.duration, currentTime: engine.audio.currentTime,
    loadInFlight, transitioning,
  })) return
  endedGuardKey = key
  void s.next(true)
})
onActiveDeck('error', () => {
  clearStallTimer()
  const { current, playing, progress } = usePlayer.getState()
  // Ignore errors from an empty/reset src; loadAndPlay caps retries.
  if (current && playing && !loadInFlight && engine.audio.src) {
    void loadAndPlay(current, true, progress)
  } else if (!loadInFlight) {
    // Not retrying (paused / no src): never leave the spinner stuck.
    usePlayer.setState({ buffering: false })
  }
})
