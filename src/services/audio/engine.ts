/**
 * Single global HTMLAudioElement for VIBEIFY.
 * One instance only — playback persists across routes.
 * Every setter guards against NaN/out-of-range values: assigning an
 * invalid volume/playbackRate/currentTime throws in some browsers.
 */
class AudioEngine {
  audio: HTMLAudioElement

  constructor() {
    this.audio = new Audio()
    this.audio.preload = 'auto'
    this.audio.crossOrigin = 'anonymous'
  }

  load(url: string) {
    if (!url) return
    if (this.audio.src !== url) {
      this.audio.src = url
    } else if (this.audio.error || this.audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
      // Same URL after a load error: force a fresh fetch, otherwise
      // play() keeps failing on the dead resource.
      this.audio.load()
    }
  }

  async play() {
    await this.audio.play()
  }

  pause() {
    this.audio.pause()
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
    if (!Number.isFinite(v)) return
    this.audio.volume = Math.min(1, Math.max(0, v))
  }

  setMuted(m: boolean) {
    this.audio.muted = m
  }

  setRate(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return
    const a = this.audio as HTMLAudioElement & {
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
