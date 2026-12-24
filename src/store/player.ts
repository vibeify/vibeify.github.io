import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { RepeatMode, Track } from '../types'
import { getStreamUrl } from '../services/api/saavn'
import { engine } from '../services/audio/engine'
import { useLibrary } from './library'
import { QUALITY_KBPS, useSettings } from './settings'
import { useStats } from './stats'
import { useUi } from './ui'
import { radioFromArtist, radioFromTrack, similarTracks } from '../services/radio'
import { recordGlobalPlay } from '../services/admin'
import { maybeAdBreak } from '../services/adGate'
import { useSiteConfig } from './siteConfig'
import { useAuth } from './auth'
import { isAdminUser } from '../services/admin'
import { prefetchLyrics } from '../services/lyrics'
import { cleanTitle, creditLine, hiResArtwork, leadArtist, sanitizeTrack, sanitizeTracks } from '../utils/format'
import { safeJSONStorage } from '../utils/storage'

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
  sleepEndsAt: number | null
  sleepAtTrackEnd: boolean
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
  setSleepTimer: (minutes: number | null) => void
  setSleepAtTrackEnd: (v: boolean) => void
  setSpeed: (rate: number) => void
  startRadio: (seed: Track) => Promise<void>
  startArtistRadio: (name: string) => Promise<void>
  clearQueue: () => void
  saveQueueAsPlaylist: () => void
}

let loadSeq = 0
let sleepTimer: ReturnType<typeof setInterval> | null = null
let autoplayFetching = false

// --- Crossfade (volume ramp; single audio element, so fade out -> switch
// -> fade in rather than overlapping two streams) ---
let fadeTimer: ReturnType<typeof setInterval> | null = null
let fadeResolve: (() => void) | null = null
function cancelFade() {
  if (fadeTimer) clearInterval(fadeTimer)
  fadeTimer = null
  // Resolve any pending ramp: cancelling mid-crossfade (e.g. user drags
  // volume) must not leave loadAndPlay awaiting forever.
  fadeResolve?.()
  fadeResolve = null
}
function rampVolume(to: number, ms: number): Promise<void> {
  cancelFade()
  if (ms <= 0) {
    engine.setVolume(to)
    return Promise.resolve()
  }
  const from = engine.audio.volume
  const started = performance.now()
  return new Promise((resolve) => {
    fadeResolve = resolve
    fadeTimer = setInterval(() => {
      const p = Math.min(1, (performance.now() - started) / ms)
      engine.setVolume(from + (to - from) * p)
      if (p >= 1) {
        cancelFade()
        resolve()
      }
    }, 40)
  })
}
// True while a new track's stream is loading; timeupdate from the previous
// track must not paint a stale seek position onto the new one.
let loadInFlight = false

// Gapless-ish: warm the next track's stream (URL + audio bytes) while
// the current one plays, so track changes start instantly. Skipped on
// data-saver connections.
let preloadAudio: HTMLAudioElement | null = null
let preloadedId = ''
function preloadNext() {
  const { queue, index, shuffle, repeat } = usePlayer.getState()
  if (shuffle || repeat === 'one' || index + 1 >= queue.length) return
  const nextTrack = queue[index + 1]
  if (!nextTrack || nextTrack.id === preloadedId) return
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (conn?.saveData) return
  preloadedId = nextTrack.id
  void getStreamUrl(nextTrack.id, false, QUALITY_KBPS[useSettings.getState().audioQuality])
    .then((url) => {
      if (preloadedId !== nextTrack.id) return
      preloadAudio ??= new Audio()
      preloadAudio.preload = 'auto'
      preloadAudio.crossOrigin = 'anonymous'
      if (preloadAudio.src !== url) preloadAudio.src = url
    })
    .catch(() => { preloadedId = '' })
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
    const timer = setTimeout(done, 4000) // never block playback on metadata
    engine.audio.addEventListener('loadedmetadata', done)
    engine.audio.addEventListener('canplay', done)
  })
}

let failureStreak = 0
async function loadAndPlay(track: Track, retried: boolean | number = false, startAt = 0): Promise<void> {
  if (!track?.id) return
  const attempt = retried === true ? 1 : retried === false ? 0 : retried
  const seq = ++loadSeq
  const crossfade = useSettings.getState().crossfadeSec
  // Fade the outgoing track down before switching (not on resume/retry).
  if (crossfade > 0 && attempt === 0 && startAt === 0 && engine.audio.src && !engine.audio.paused) {
    await rampVolume(0, crossfade * 450)
    if (seq !== loadSeq) return
  } else {
    cancelFade()
  }
  loadInFlight = true
  engine.pause() // stop the old track painting progress onto the new one
  usePlayer.setState({
    current: track,
    buffering: true,
    playing: false,
    progress: startAt,
    resumeAt: startAt,
    duration: track.duration || 0,
  })
  // Warm the lyrics cache in the background (this track + next in queue)
  // so opening the lyrics panel is instant, even mid-song.
  prefetchLyrics(track)
  const { queue, index } = usePlayer.getState()
  if (queue[index]?.id === track.id) prefetchLyrics(queue[index + 1])
  try {
    // Chosen quality for the first tries; last retry falls back to the
    // original (320 kbps) URL in case a quality variant is missing.
    const kbps = attempt < 2 ? QUALITY_KBPS[useSettings.getState().audioQuality] : undefined
    const url = await getStreamUrl(track.id, attempt > 0, kbps)
    if (seq !== loadSeq) return
    engine.load(url)
    engine.setRate(useSettings.getState().speed)
    engine.setVolume(crossfade > 0 && attempt === 0 ? 0 : usePlayer.getState().volume)
    engine.setMuted(usePlayer.getState().muted)
    if (startAt > 0) {
      await waitForMetadata()
      if (seq !== loadSeq) return
      engine.seek(startAt)
    }
    await engine.play()
    if (seq !== loadSeq) return
    loadInFlight = false
    failureStreak = 0
    usePlayer.setState({ playing: true, buffering: false, progress: engine.audio.currentTime })
    if (crossfade > 0 && attempt === 0) {
      void rampVolume(usePlayer.getState().volume, crossfade * 450)
    }
    useLibrary.getState().pushRecent(track)
    useStats.getState().recordPlay(track)
    recordGlobalPlay(track)
    updateMediaSession(track)
    preloadNext()
  } catch (err) {
    if (seq !== loadSeq) return
    loadInFlight = false
    // play() interrupted by a pause/new load (rapid clicking) rejects
    // with AbortError — not a stream failure, never retry/toast for it.
    if (err instanceof Error && err.name === 'AbortError') {
      usePlayer.setState({ playing: false, buffering: false })
      return
    }
    // Expired/broken stream: refetch a fresh URL up to twice with a
    // short backoff before giving up on this track.
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
      if (seq !== loadSeq) return
      return loadAndPlay(track, attempt + 1, startAt)
    }
    usePlayer.setState({ playing: false, buffering: false })
    failureStreak += 1
    const { queue, index } = usePlayer.getState()
    if (failureStreak < 3 && queue.length > 1 && index + 1 < queue.length) {
      useUi.getState().toast('Track unavailable — skipping to next')
      void usePlayer.getState().next()
    } else {
      failureStreak = 0
      useUi.getState().toast(
        navigator.onLine === false
          ? 'You are offline. Check your connection.'
          : 'Could not play this track. Try another.',
      )
    }
  }
}

function updateMediaSession(track: Track) {
  if (!('mediaSession' in navigator)) return
  try {
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: creditLine(track),
    album: 'VIBEIFY',
    artwork: track.artwork ? [{ src: hiResArtwork(track.artwork) || track.artwork, sizes: '500x500', type: 'image/jpeg' }] : [],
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
      sleepEndsAt: null,
      sleepAtTrackEnd: false,
      history: [],

      playQueue: async (tracks, startIndex = 0, shuffle = false) => {
        const clean = sanitizeTracks(tracks)
        if (!clean.length) return
        const start = Number.isInteger(startIndex)
          ? Math.min(clean.length - 1, Math.max(0, startIndex))
          : 0
        const queue = shuffle
          ? [clean[start], ...clean.filter((_, i) => i !== start).sort(() => Math.random() - 0.5)]
          : clean
        const index = shuffle ? 0 : start
        set({ queue, index, history: [], shuffle: shuffle || get().shuffle })
        await loadAndPlay(queue[index])
      },

      playTrack: async (track, queue) => {
        const cleanTrack = sanitizeTrack(track)
        if (!cleanTrack) return
        const cleanQueue = sanitizeTracks(queue)
        const q = cleanQueue.length ? cleanQueue : [cleanTrack]
        const index = Math.max(0, q.findIndex((t) => t.id === cleanTrack.id))
        set({ queue: q, index, history: [] })
        await loadAndPlay(q[index])
      },

      toggle: async () => {
        const { current, playing, resumeAt, progress } = get()
        if (!current) return
        if (playing) {
          engine.pause()
          set({ playing: false, resumeAt: engine.audio.currentTime, progress: engine.audio.currentTime })
        } else {
          try {
            if (!engine.audio.src) {
              // First play after a reload: seek back to the saved position.
              const startAt = Math.max(resumeAt, progress)
              const dur = current.duration || get().duration
              await loadAndPlay(current, false, dur && startAt >= dur - 2 ? 0 : startAt)
            } else {
              await engine.play()
              set({ playing: true })
            }
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') {
              set({ playing: false })
              return
            }
            await loadAndPlay(current, true, Math.max(resumeAt, progress))
          }
        }
      },

      next: async (auto = false) => {
        const { queue, index, shuffle, repeat, current, history } = get()
        if (!queue.length) return
        if (auto && repeat === 'one' && current) {
          engine.seek(0)
          await engine.play().catch(() => loadAndPlay(current, true))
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
          }
        }
        let nextIndex: number
        if (shuffle && queue.length > 1) {
          // Avoid replaying recently heard tracks until the pool thins.
          const recentIds = new Set(history.slice(-Math.min(10, queue.length - 1)).map((t) => t.id))
          const pool = queue
            .map((_, i) => i)
            .filter((i) => i !== index && !recentIds.has(queue[i].id))
          const choices = pool.length ? pool : queue.map((_, i) => i).filter((i) => i !== index)
          nextIndex = choices[Math.floor(Math.random() * choices.length)]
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
              const more = await similarTracks(current, queue, 15)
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
              set({ buffering: false })
            }
            set({ playing: false })
            return
          } else {
            set({ playing: false })
            return
          }
        }
        if (current) set({ history: [...history.slice(-30), current] })
        set({ index: nextIndex })
        await loadAndPlay(queue[nextIndex])
      },

      prev: async () => {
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
        const prevIndex = index - 1 < 0 ? queue.length - 1 : index - 1
        if (queue[prevIndex]) {
          set({ index: prevIndex })
          await loadAndPlay(queue[prevIndex])
        }
      },

      seek: (seconds) => {
        if (!Number.isFinite(seconds)) return
        const dur = get().duration || engine.audio.duration
        const clamped = Math.max(
          0,
          Number.isFinite(dur) && dur > 0 ? Math.min(seconds, Math.max(0, dur - 0.25)) : seconds,
        )
        if (engine.audio.src) engine.seek(clamped)
        set({ progress: clamped, resumeAt: clamped })
      },
      setVolume: (v) => {
        if (!Number.isFinite(v)) return
        v = Math.min(1, Math.max(0, v))
        cancelFade()
        engine.setVolume(v)
        set({ volume: v, muted: v === 0 ? get().muted : false })
        if (v > 0) engine.setMuted(false)
      },
      toggleMute: () => {
        const muted = !get().muted
        engine.setMuted(muted)
        set({ muted })
      },
      toggleShuffle: () => {
        const shuffle = !get().shuffle
        set({ shuffle })
        useUi.getState().toast(shuffle ? 'Shuffle on' : 'Shuffle off')
      },
      cycleRepeat: () => {
        const order: RepeatMode[] = ['off', 'all', 'one']
        const repeat = order[(order.indexOf(get().repeat) + 1) % 3]
        set({ repeat })
        useUi.getState().toast(
          repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one',
        )
      },
      addToQueue: (t) => {
        const clean = sanitizeTrack(t)
        if (!clean) return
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
        useUi.getState().toast(`Starting ${leadArtist(seed)} radio…`)
        try {
          const queue = await radioFromTrack(seed)
          if (queue.length < 2) throw new Error('empty')
          set({ queue, index: 0, history: [] })
          await loadAndPlay(queue[0])
          useUi.getState().toast(`Radio · ${cleanTitle(seed.title)}`)
        } catch {
          useUi.getState().toast('Could not start radio. Try again.')
        }
      },
      startArtistRadio: async (name) => {
        useUi.getState().toast(`Starting ${name} radio…`)
        try {
          const queue = await radioFromArtist(name)
          if (!queue.length) throw new Error('empty')
          set({ queue, index: 0, history: [] })
          await loadAndPlay(queue[0])
          useUi.getState().toast(`Radio · ${name}`)
        } catch {
          useUi.getState().toast('Could not start radio. Try again.')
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
      setExpanded: (v) => set({ expanded: v }),
      setLyricsOpen: (v) => set({ lyricsOpen: v }),
      setQueueOpen: (v) => set({ queueOpen: v }),
      setSleepAtTrackEnd: (v) => {
        if (sleepTimer) clearInterval(sleepTimer)
        set({ sleepAtTrackEnd: v, sleepEndsAt: null })
        useUi.getState().toast(v ? 'Sleep timer: end of track' : 'Sleep timer off')
      },
      setSleepTimer: (minutes) => {
        if (sleepTimer) clearInterval(sleepTimer)
        if (!minutes || !Number.isFinite(minutes) || minutes <= 0) {
          set({ sleepEndsAt: null, sleepAtTrackEnd: false })
          useUi.getState().toast('Sleep timer off')
          return
        }
        const ends = Date.now() + minutes * 60 * 1000
        set({ sleepEndsAt: ends, sleepAtTrackEnd: false })
        useUi.getState().toast(`Sleep timer: ${minutes} min`)
        sleepTimer = setInterval(() => {
          if (Date.now() >= ends) {
            if (sleepTimer) clearInterval(sleepTimer)
            engine.pause()
            usePlayer.setState({ playing: false, sleepEndsAt: null })
            useUi.getState().toast('Sleep timer ended')
          }
        }, 1000)
      },
    }),
    {
      name: 'vibeify-player',
      storage: safeJSONStorage(),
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
        const queue = sanitizeTracks(p.queue)
        const index =
          Number.isInteger(p.index) && (p.index as number) >= 0 && (p.index as number) < queue.length
            ? (p.index as number)
            : queue.length
              ? 0
              : -1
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

// Wire audio element events into the store (once).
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
engine.audio.addEventListener('timeupdate', () => {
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
})
// Smooth progress via rAF (timeupdate alone ticks too coarsely).
// The loop only runs while playing — no perpetual rAF when paused.
let progressRaf = 0
function progressLoop() {
  const { playing, progress } = usePlayer.getState()
  if (!playing) {
    progressRaf = 0
    return
  }
  if (!loadInFlight && engine.audio.src) {
    const t = engine.audio.currentTime
    if (Math.abs(t - progress) > 0.9) usePlayer.setState({ progress: t })
  }
  progressRaf = requestAnimationFrame(progressLoop)
}
usePlayer.subscribe((s, prev) => {
  if (s.playing && !prev.playing && !progressRaf) progressRaf = requestAnimationFrame(progressLoop)
})
// Apply persisted speed now and whenever it changes in settings.
engine.setRate(useSettings.getState().speed)
useSettings.subscribe((s, prev) => {
  if (s.speed !== prev.speed) engine.setRate(s.speed)
  if (s.audioQuality !== prev.audioQuality) void reloadAtQuality()
})

/**
 * Quality changed in settings: reload the current stream at the new
 * bitrate from the exact same position, preserving play/pause state.
 * No track loaded (or a load already in flight) → next track picks it up.
 */
async function reloadAtQuality(): Promise<void> {
  const { current, playing } = usePlayer.getState()
  if (!current || !engine.audio.src || loadInFlight) return
  const seq = ++loadSeq
  const pos = engine.audio.currentTime
  const wasPlaying = playing && !engine.audio.paused
  loadInFlight = true
  usePlayer.setState({ buffering: true })
  try {
    const url = await getStreamUrl(current.id, false, QUALITY_KBPS[useSettings.getState().audioQuality])
    if (seq !== loadSeq) return
    engine.load(url)
    engine.setRate(useSettings.getState().speed)
    engine.setVolume(usePlayer.getState().volume)
    engine.setMuted(usePlayer.getState().muted)
    await waitForMetadata()
    if (seq !== loadSeq) return
    engine.seek(pos)
    if (wasPlaying) await engine.play()
    if (seq !== loadSeq) return
    loadInFlight = false
    usePlayer.setState({ buffering: false, playing: wasPlaying, progress: pos, resumeAt: pos })
  } catch {
    if (seq !== loadSeq) return
    loadInFlight = false
    // New-quality stream failed — recover with the original URL in place.
    void loadAndPlay(current, 2, pos)
  }
}
engine.audio.addEventListener('loadedmetadata', () => {
  const d = engine.audio.duration
  if (!Number.isFinite(d) || d <= 0) return
  // Real stream duration wins over catalog metadata, and is written
  // back onto current + queue so list and player never disagree.
  const { current, queue, index } = usePlayer.getState()
  const rounded = Math.round(d)
  usePlayer.setState({
    duration: d,
    current: current ? { ...current, duration: rounded } : current,
    queue:
      current && queue[index]?.id === current.id
        ? queue.map((q, i) => (i === index ? { ...q, duration: rounded } : q))
        : queue,
  })
})
engine.audio.addEventListener('waiting', () => { if (!engine.audio.paused) usePlayer.setState({ buffering: true }) })
engine.audio.addEventListener('stalled', () => {
  if (usePlayer.getState().playing) usePlayer.setState({ buffering: true })
})
engine.audio.addEventListener('canplay', () => usePlayer.setState({ buffering: false }))
engine.audio.addEventListener('playing', () =>
  usePlayer.setState({ buffering: false, playing: true }),
)
engine.audio.addEventListener('pause', () => {
  if (loadInFlight || engine.audio.ended) {
    usePlayer.setState({ playing: false })
    return
  }
  const t = engine.audio.currentTime
  lastResumeSave = t
  usePlayer.setState({ playing: false, progress: t, resumeAt: t })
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
window.addEventListener('beforeunload', savePosition)
engine.audio.addEventListener('ended', () => {
  const s = usePlayer.getState()
  if (s.sleepAtTrackEnd) {
    usePlayer.setState({ playing: false, sleepAtTrackEnd: false, progress: 0, resumeAt: 0 })
    useUi.getState().toast('Sleep timer ended')
    return
  }
  void s.next(true)
})
engine.audio.addEventListener('error', () => {
  const { current, playing, progress } = usePlayer.getState()
  // Ignore errors from an empty/reset src; loadAndPlay caps retries.
  if (current && playing && !loadInFlight && engine.audio.src) {
    void loadAndPlay(current, true, progress)
  }
})
