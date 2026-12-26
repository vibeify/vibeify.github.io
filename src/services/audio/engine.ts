/**
 * Dual-deck audio engine for VIBEIFY.
 * `audio` is the active deck (what the UI/lyrics clock reads);
 * `standby` preloads the next track so transitions can be truly
 * gapless, or overlap both decks for a real crossfade. `swap()`
 * exchanges the decks — the incoming track becomes active while the
 * outgoing one fades out on the standby deck.
 * Every setter guards against NaN/out-of-range values: assigning an
 * invalid volume/playbackRate/currentTime throws in some browsers.
 */
function makeDeck(): HTMLAudioElement {
  const a = new Audio()
  a.preload = 'auto'
  // Never set crossOrigin: the stream CDN sends no CORS headers, so a
  // CORS-mode media request is blocked and playback never starts.
  // Plain (no-CORS) playback works; we never read samples from decks.
  return a
}

class AudioEngine {
  audio: HTMLAudioElement
  standby: HTMLAudioElement

  constructor() {
    this.audio = makeDeck()
    this.standby = makeDeck()
  }

  /** Exchange active/standby decks (crossfade / gapless handover). */
  swap() {
    const old = this.audio
    this.audio = this.standby
    this.standby = old
  }

  load(url: string) {
    this.loadInto(this.audio, url)
  }

  loadStandby(url: string) {
    this.loadInto(this.standby, url)
  }

  loadInto(deck: HTMLAudioElement, url: string) {
    if (!url) return
    if (deck.src !== url) {
      deck.src = url
    } else if (deck.error || deck.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
      // Same URL after a load error: force a fresh fetch, otherwise
      // play() keeps failing on the dead resource.
      deck.load()
    }
  }

  async play() {
    await this.audio.play()
  }

  pause() {
    this.audio.pause()
  }

  /** Pause both decks (user pause / hard stop during a crossfade). */
  pauseAll() {
    this.audio.pause()
    this.standby.pause()
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds)) return
    const dur = this.audio.duration
    const max = Number.isFinite(dur) && dur > 0 ? Math.max(0, dur - 0.25) : seconds
    try {
      this.audio.currentTime = Math.min(Math.max(0, seconds), Math.max(0, max))
    } catch {
      /* no seekable resource yet — caller state still updates */
    }
  }

  setVolume(v: number) {
    this.setDeckVolume(this.audio, v)
  }

  setDeckVolume(deck: HTMLAudioElement, v: number) {
    if (!Number.isFinite(v)) return
    deck.volume = Math.min(1, Math.max(0, v))
  }

  setMuted(m: boolean) {
    this.audio.muted = m
    this.standby.muted = m
  }

  setRate(rate: number) {
    this.setDeckRate(this.audio, rate)
    this.setDeckRate(this.standby, rate)
  }

  setDeckRate(deck: HTMLAudioElement, rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return
    const a = deck as HTMLAudioElement & {
      preservesPitch?: boolean
      webkitPreservesPitch?: boolean
    }
    a.preservesPitch = true
    a.webkitPreservesPitch = true
    try {
      a.playbackRate = Math.min(4, Math.max(0.25, rate))
    } catch {
      /* unsupported rate — keep current */
    }
  }
}

export const engine = new AudioEngine()
