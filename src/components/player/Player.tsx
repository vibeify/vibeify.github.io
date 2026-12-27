import {
  Heart, ListMusic, Loader2, Maximize2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, AudioLines, Music2, SkipForward, Volume2, VolumeX,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { artworkSrcSet, cleanTitle, creditLine, fmtTime, hiResArtwork } from '../../utils/format'
import { Artwork } from '../common/Artwork'
import { engine } from '../../services/audio/engine'
import { haptic } from './playerShared'

function useFill(value: number, max: number) {
  return { '--fill': `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%` } as React.CSSProperties
}

export function ShuffleButton({ large = false }: { large?: boolean }) {
  const shuffle = usePlayer((s) => s.shuffle)
  const toggleShuffle = usePlayer((s) => s.toggleShuffle)
  const icon = large ? 23 : 19
  return (
      <button
        className={`toggle-btn ${large ? 'lg' : ''}`}
        data-active={shuffle}
        aria-pressed={shuffle}
        aria-label={shuffle ? 'Shuffle on' : 'Shuffle off'}
        title={shuffle ? 'Shuffle on' : 'Shuffle off'}
        onClick={toggleShuffle}
      >
        <Shuffle size={icon} strokeWidth={2.1} />
      </button>
  )
}

export function RepeatButton({ large = false }: { large?: boolean }) {
  const repeat = usePlayer((s) => s.repeat)
  const cycleRepeat = usePlayer((s) => s.cycleRepeat)
  const icon = large ? 23 : 19
  return (
      <button
        className={`toggle-btn ${large ? 'lg' : ''}`}
        data-active={repeat !== 'off'}
        aria-pressed={repeat !== 'off'}
        aria-label={`Repeat ${repeat}`}
        title={`Repeat ${repeat}`}
        onClick={cycleRepeat}
      >
        {repeat === 'one' ? <Repeat1 size={icon} strokeWidth={2.1} /> : <Repeat size={icon} strokeWidth={2.1} />}
        {repeat === 'one' && <span className="badge-one">1</span>}
      </button>
  )
}

export function PlayButton({ large = false }: { large?: boolean }) {
  const playing = usePlayer((s) => s.playing)
  const buffering = usePlayer((s) => s.buffering)
  const toggle = usePlayer((s) => s.toggle)
  return (
    <button
      onClick={() => void toggle()}
      aria-label={playing ? 'Pause' : 'Play'}
      className={`play-main grid flex-none place-items-center rounded-full ${
        large ? 'h-14 w-14 sm:h-[72px] sm:w-[72px]' : 'h-11 w-11'
      }`}
    >
      {buffering ? (
        <Loader2 size={large ? 30 : 20} className="animate-spin" />
      ) : playing ? (
        <Pause size={large ? 30 : 20} className="fill-current" />
      ) : (
        <Play size={large ? 30 : 20} className="ml-1 fill-current" />
      )}
    </button>
  )
}

/**
 * Visibility gate for rAF painters: the mini-player seek bar is
 * display:none on phones and MobileProgress is display:none on
 * desktop — neither should burn a 60fps loop. IntersectionObserver
 * reports display:none as not intersecting.
 */
function useOnScreen<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [onScreen, setOnScreen] = useState(true)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => setOnScreen(entries.some((e) => e.isIntersecting)),
      { rootMargin: '40px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return { ref, onScreen }
}

export function SeekBar({ compact = false }: { compact?: boolean }) {
  const playing = usePlayer((s) => s.playing)
  // Repaint once on seek-while-paused (no rAF loop runs then).
  const pausedProgress = usePlayer((s) => (s.playing ? 0 : s.progress))
  // While buffering a new track the deck may still hold the previous
  // song's src/clock — paint the store position (reset to the new
  // track's start) instead of the stale deck time.
  const bufferingProgress = usePlayer((s) => (s.buffering ? s.progress : null))
  const duration = usePlayer((s) => s.duration)
  const seek = usePlayer((s) => s.seek)
  const currentId = usePlayer((s) => s.current?.id)
  const { ref: inputRef, onScreen } = useOnScreen<HTMLInputElement>()
  const timeRef = useRef<HTMLSpanElement>(null)
  // Drag value lives in a ref + direct DOM paint: pointermove must not
  // re-render React (the old setState-per-move fought the rAF painter).
  const dragRef = useRef<number | null>(null)
  const paintedRef = useRef({ fill: -1, second: -1 })
  useEffect(() => { dragRef.current = null }, [currentId])

  const paintValue = (t: number) => {
    const el = inputRef.current
    if (!el) return
    const clamped = Math.min(Math.max(0, t), duration || 0)
    // step="any": thumb glides continuously instead of snapping to
    // 0.1s steps; keyboard jumps are handled explicitly below.
    if (Math.abs(Number(el.value) - clamped) > 0.005) el.value = String(clamped)
    const fill = duration > 0 ? Math.min(100, (clamped / duration) * 100) : 0
    if (Math.abs(fill - paintedRef.current.fill) > 0.02) {
      paintedRef.current.fill = fill
      el.style.setProperty('--fill', `${fill}%`)
    }
    const second = Math.floor(clamped)
    if (second !== paintedRef.current.second) {
      paintedRef.current.second = second
      if (timeRef.current) timeRef.current.textContent = fmtTime(clamped)
      el.setAttribute('aria-valuetext', `${fmtTime(clamped)} of ${fmtTime(duration)}`)
    }
  }
  const paintRef = useRef(paintValue)
  useEffect(() => {
    paintRef.current = paintValue
  })

  // Paint progress straight to DOM via rAF: no React re-render per
  // frame. Loop only while playing, tab visible AND bar on screen;
  // otherwise paint once (seek/track change/pause/resize into view).
  useEffect(() => {
    const paint = () => {
      if (dragRef.current != null) return
      paintRef.current(
        bufferingProgress ?? (playing ? engine.audio.currentTime || 0 : pausedProgress),
      )
    }
    paint()
    if (!playing || !onScreen) return
    let raf = 0
    const tick = () => {
      if (!document.hidden) paint()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [duration, currentId, playing, pausedProgress, bufferingProgress, onScreen])

  const commitDrag = () => {
    if (dragRef.current != null) seek(dragRef.current)
    dragRef.current = null
  }
  const cancelDrag = () => {
    // Pointer cancelled (scroll takeover, OS gesture): revert the
    // preview instead of seeking, and never leave the painter frozen.
    dragRef.current = null
    paintRef.current(
      bufferingProgress ?? (playing ? engine.audio.currentTime || 0 : pausedProgress),
    )
  }
  const initial = bufferingProgress ?? pausedProgress
  return (
    <div className="flex w-full items-center gap-2.5">
      {!compact && <span ref={timeRef} className="w-9 flex-none text-right text-[11px] tabular-nums text-fog sm:w-10">{fmtTime(initial)}</span>}
      <input
        ref={inputRef}
        type="range"
        min={0}
        max={duration || 0}
        step="any"
        defaultValue={0}
        // Inline transition:none — the global range rule eases
        // `background` over .25s, which made the fill lag the thumb.
        style={{ ...useFill(initial, duration), transition: 'none', touchAction: 'pan-y' }}
        aria-label="Seek"
        className="min-w-0 flex-1"
        onChange={(e) => {
          const v = Number(e.target.value)
          dragRef.current = v
          paintRef.current(v)
        }}
        onPointerUp={commitDrag}
        onPointerCancel={cancelDrag}
        onBlur={() => { if (dragRef.current != null) commitDrag() }}
        onKeyDown={(e) => {
          const base = dragRef.current ?? (playing ? engine.audio.currentTime : pausedProgress)
          const step = e.shiftKey ? 15 : 5
          let target: number | null = null
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') target = base + step
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') target = base - step
          else if (e.key === 'PageUp') target = base + 30
          else if (e.key === 'PageDown') target = base - 30
          else if (e.key === 'Home') target = 0
          else if (e.key === 'End') target = duration
          if (target == null) return
          e.preventDefault()
          dragRef.current = null
          seek(target)
          paintRef.current(target)
        }}
      />
      {!compact && <span className="w-9 flex-none text-[11px] tabular-nums text-fog sm:w-10">{fmtTime(duration)}</span>}
    </div>
  )
}

/** Mobile progress line painted via rAF transform, zero re-renders.
 *  Loop gated on playing + tab visible + on screen (it is md:hidden,
 *  so desktop never runs it); one paint when paused. */
function MobileProgress() {
  const { ref, onScreen } = useOnScreen<HTMLDivElement>()
  const playing = usePlayer((s) => s.playing)
  const currentId = usePlayer((s) => s.current?.id)
  const progress = usePlayer((s) => (s.playing ? 0 : s.progress))
  const bufferingProgress = usePlayer((s) => (s.buffering ? s.progress : null))
  const storeDuration = usePlayer((s) => s.duration)
  const paintedRef = useRef(-1)
  useEffect(() => {
    const paint = () => {
      // Buffering/paused: store position, not a stale deck clock.
      const d = bufferingProgress != null || !playing ? storeDuration : engine.audio.duration
      const t =
        bufferingProgress ?? (playing ? engine.audio.currentTime : progress)
      const pct = Number.isFinite(d) && d > 0 ? Math.min(1, Math.max(0, t / d)) : 0
      // Skip identical transforms (paused clock, buffering stall).
      if (ref.current && Math.abs(pct - paintedRef.current) > 0.0004) {
        paintedRef.current = pct
        ref.current.style.transform = `scaleX(${pct})`
      }
    }
    paint()
    if (!playing || !onScreen) return
    let raf = 0
    const tick = () => {
      if (!document.hidden) paint()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, currentId, progress, bufferingProgress, storeDuration, onScreen, ref])
  return (
    <div
      ref={ref}
      className="absolute left-0 top-0 h-[3px] w-full origin-left bg-cobalt-bright md:hidden"
      style={{ transform: 'scaleX(0)', willChange: 'transform' }}
    />
  )
}

/**
 * Full-player cover with a real crossfade: the outgoing cover stays
 * mounted under the incoming one, which fades/scales in only after
 * it has decoded (next-track art is preloaded by the player store,
 * so this is normally instant). Sized srcset: 56px thumb in mobile
 * lyrics mode, ~440px hero otherwise — never the 1000px original.
 */
export function PlayerArtwork({
  src,
  trackId,
  lyricsOpen,
}: {
  src?: string
  trackId: string
  lyricsOpen: boolean
}) {
  const dataSaver = useSettings((s) => s.dataSaver)
  const [layers, setLayers] = useState<{ id: string; src?: string; ready: boolean }[]>([
    { id: trackId, src, ready: false },
  ])
  const [prevId, setPrevId] = useState(trackId)
  if (trackId !== prevId) {
    setPrevId(trackId)
    setLayers((prev) => [...prev.slice(-1), { id: trackId, src, ready: false }])
  }
  const markReady = (id: string) =>
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ready: true } : l)))
  // Once the top layer is in, drop the outgoing one.
  const top = layers[layers.length - 1]
  useEffect(() => {
    if (!top?.ready || layers.length < 2) return
    const t = setTimeout(() => setLayers((prev) => prev.slice(-1)), 600)
    return () => clearTimeout(t)
  }, [top?.ready, layers.length])

  const srcSetFor = (layerSrc?: string) =>
    layerSrc
      ? artworkSrcSet(layerSrc, dataSaver ? [50, 100, 150, 250] : [50, 100, 250, 400, 500, 600, 800, 1000])
      : undefined
  const sizes = lyricsOpen
    ? '(max-width: 639px) 56px, (max-width: 767px) 64px, 430px'
    : '(max-width: 767px) 84vw, 440px'
  return (
    <div
      className={`relative aspect-square overflow-hidden transition-[width,border-radius] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        lyricsOpen
          ? 'lyr-artwork w-14 rounded-[14px] sm:w-16 sm:rounded-[16px] md:w-full md:rounded-[32px]'
          : 'w-full rounded-[28px] shadow-2xl shadow-black/80'
      }`}
    >
      <span className="artwork-placeholder" aria-hidden="true">
        <Music2 className="artwork-placeholder-icon" strokeWidth={1.6} />
      </span>
      {layers.map((layer, i) =>
        layer.src ? (
          <img
            key={layer.id}
            src={hiResArtwork(layer.src, dataSaver ? 250 : 500)}
            srcSet={srcSetFor(layer.src)}
            sizes={sizes}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            fetchPriority={i === layers.length - 1 ? 'high' : 'low'}
            ref={(el) => {
              if (el?.complete && el.naturalWidth > 0 && !layer.ready) markReady(layer.id)
            }}
            onLoad={(e) => {
              const el = e.currentTarget
              if (typeof el.decode === 'function') {
                el.decode().then(
                  () => markReady(layer.id),
                  () => markReady(layer.id),
                )
              } else markReady(layer.id)
            }}
            onError={() => markReady(layer.id)}
            className="absolute inset-0 h-full w-full object-cover"
            style={{
              opacity: layer.ready ? 1 : 0,
              transform: layer.ready ? 'scale(1)' : 'scale(1.04)',
              transition:
                'opacity 0.55s cubic-bezier(0.22,1,0.36,1), transform 0.7s cubic-bezier(0.22,1,0.36,1)',
            }}
          />
        ) : null,
      )}
    </div>
  )
}

/**
 * Blurred full-screen backdrop, crossfading between tracks at a
 * small size (250px is plenty under a 56px blur — the old code
 * painted the full 500-1000px cover, blurred, every frame).
 */
export function PlayerBackdrop({ src, trackId, lyricsOpen }: { src?: string; trackId: string; lyricsOpen: boolean }) {
  const dataSaver = useSettings((s) => s.dataSaver)
  const sized = src ? hiResArtwork(src, dataSaver ? 150 : 250) : undefined
  const [layers, setLayers] = useState<{ id: string; src?: string; ready: boolean }[]>([
    { id: trackId, src: sized, ready: false },
  ])
  const [prevId, setPrevId] = useState(trackId)
  if (trackId !== prevId) {
    setPrevId(trackId)
    setLayers((prev) => [...prev.slice(-1), { id: trackId, src: sized, ready: false }])
  }
  const markReady = (id: string) =>
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ready: true } : l)))
  const top = layers[layers.length - 1]
  useEffect(() => {
    if (!top?.ready || layers.length < 2) return
    const t = setTimeout(() => setLayers((prev) => prev.slice(-1)), 750)
    return () => clearTimeout(t)
  }, [top?.ready, layers.length])
  return (
    <>
      {layers.map((layer) =>
        layer.src ? (
          <img
            key={layer.id}
            src={layer.src}
            alt=""
            aria-hidden="true"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            fetchPriority="low"
            ref={(el) => {
              if (el?.complete && el.naturalWidth > 0 && !layer.ready) markReady(layer.id)
            }}
            onLoad={() => markReady(layer.id)}
            onError={() => markReady(layer.id)}
            className={`lyr-bg-drift pointer-events-none fixed inset-0 h-full w-full object-cover transition-opacity duration-700 ${
              lyricsOpen ? 'opacity-[0.62]' : 'opacity-30'
            }`}
            style={{ opacity: layer.ready ? undefined : 0 }}
          />
        ) : null,
      )}
    </>
  )
}

export function VolumeControl({ full = false }: { full?: boolean }) {
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const setVolume = usePlayer((s) => s.setVolume)
  const toggleMute = usePlayer((s) => s.toggleMute)
  // Volume dragged to 0 is muted too: icon, label and pressed state agree.
  const isMuted = muted || volume === 0
  return (
    <div className={full ? 'player-volume hidden items-center gap-1 md:flex' : 'hidden items-center gap-1 lg:flex'}>
      <button
        className={full ? 'toggle-btn lg' : 'icon-btn h-10 w-10'}
        data-active={isMuted}
        onClick={toggleMute}
        aria-label={isMuted ? 'Unmute' : 'Mute'}
        aria-pressed={isMuted}
        title={isMuted ? 'Unmute' : 'Mute'}
      >
        {isMuted ? <VolumeX size={full ? 21 : 19} strokeWidth={2.1} /> : <Volume2 size={full ? 21 : 19} strokeWidth={2.1} />}
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        style={{ ...useFill(muted ? 0 : volume, 1), transition: 'none' }}
        aria-label="Volume"
        title="Volume"
        className={full ? 'w-20 min-w-0 sm:w-24' : 'w-24'}
        onChange={(e) => setVolume(Number(e.target.value))}
      />
    </div>
  )
}

export function LikeButton({ size = 19 }: { size?: number }) {
  const current = usePlayer((s) => s.current)
  const liked = useLibrary((s) => (current ? s.isLiked(current) : false))
  const toast = useUi((s) => s.toast)
  if (!current) return null
  return (
    <button
      className="icon-btn h-11 w-11"
      aria-label={liked ? 'Unlike' : 'Like'}
      aria-pressed={liked}
      onClick={() => toast(useLibrary.getState().toggleLike(current) ? 'Added to Liked Songs' : 'Removed from Liked Songs')}
    >
      <Heart size={size} className={liked ? 'fill-current text-cobalt-bright' : ''} />
    </button>
  )
}

/** Premium pill lyrics toggle — glass when off, cobalt gradient + glow when on. */
export function LyricsButton({ compact = false, onToggle }: { compact?: boolean; onToggle?: () => void }) {
  const lyricsOpen = usePlayer((s) => s.lyricsOpen)
  const setLyricsOpen = usePlayer((s) => s.setLyricsOpen)
  const setExpanded = usePlayer((s) => s.setExpanded)
  return (
    <button
      className={`lyrics-btn ${compact ? 'compact' : ''}`}
      data-active={lyricsOpen}
      aria-pressed={lyricsOpen}
      aria-label={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
      title="Lyrics"
      onClick={() => {
        if (onToggle) onToggle()
        else { setLyricsOpen(!lyricsOpen); setExpanded(true) }
      }}
    >
      <span className="lyrics-btn-icon">
        <AudioLines size={compact ? 17 : 19} strokeWidth={2.3} />
      </span>
      Lyrics
    </button>
  )
}

export function PlayerBar() {
  const current = usePlayer((s) => s.current)
  const playing = usePlayer((s) => s.playing)
  const next = usePlayer((s) => s.next)
  const prev = usePlayer((s) => s.prev)
  const setExpanded = usePlayer((s) => s.setExpanded)
  const queueOpen = usePlayer((s) => s.queueOpen)
  const setQueueOpen = usePlayer((s) => s.setQueueOpen)
  // Mobile swipe: up = expand, left = next, right = previous.
  // Drag follows the finger (damped); a completed swipe suppresses the tap.
  const touch = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const [drag, setDrag] = useState({ x: 0, y: 0 })

  if (!current) return null

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    touch.current = { x: t.clientX, y: t.clientY }
    swiped.current = false
  }
  const onTouchMove = (e: React.TouchEvent) => {
    if (!touch.current || window.innerWidth >= 768) return
    const t = e.touches[0]
    const dx = t.clientX - touch.current.x
    const dy = t.clientY - touch.current.y
    if (Math.abs(dx) > Math.abs(dy)) setDrag({ x: dx * 0.45, y: 0 })
    else if (dy < 0) setDrag({ x: 0, y: dy * 0.35 })
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touch.current) return
    const t = e.changedTouches[0]
    const dx = t.clientX - touch.current.x
    const dy = t.clientY - touch.current.y
    touch.current = null
    setDrag({ x: 0, y: 0 })
    if (window.innerWidth >= 768) return
    if (dy < -56 && Math.abs(dy) > Math.abs(dx)) {
      swiped.current = true
      haptic()
      setExpanded(true)
    } else if (dx < -64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swiped.current = true
      haptic()
      void next()
    } else if (dx > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swiped.current = true
      haptic()
      void prev()
    }
  }

  return (
    <div className="fixed inset-x-0 bottom-[calc(68px+env(safe-area-inset-bottom))] z-50 px-2 md:static md:z-auto md:flex-none md:px-0">
      <div
        className="group relative overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl shadow-black/70 transition-shadow duration-300 md:rounded-none md:border-x-0 md:border-b-0 md:hover:shadow-[0_-12px_44px_rgba(52,84,161,0.28)]"
        style={{
          transform: drag.x || drag.y ? `translate(${drag.x}px, ${drag.y}px)` : undefined,
          transition: drag.x || drag.y ? 'none' : 'transform 0.28s cubic-bezier(0.22,1,0.36,1)',
          touchAction: 'pan-y',
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onClickCapture={(e) => {
          if (swiped.current) {
            e.preventDefault()
            e.stopPropagation()
            swiped.current = false
          }
        }}
        aria-label="Mini player. Swipe up to expand, left for next, right for previous."
      >
        {/* Swipe hint labels, revealed while dragging */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-[11px] font-bold uppercase tracking-[0.18em] text-cobalt-bright transition-opacity md:hidden"
          style={{ opacity: drag.x < -18 ? 1 : 0 }}
        >
          Next
        </span>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-4 top-1/2 z-10 -translate-y-1/2 text-[11px] font-bold uppercase tracking-[0.18em] text-cobalt-bright transition-opacity md:hidden"
          style={{ opacity: drag.x > 18 ? 1 : 0 }}
        >
          Prev
        </span>
        <MobileProgress />
        <div className="mx-auto flex max-w-[1600px] items-center gap-1.5 px-2.5 py-2.5 sm:gap-2 sm:px-3 md:gap-4 md:px-5 md:py-3">
          <button
            className="flex min-w-0 flex-1 items-center gap-3 text-left md:max-w-[230px] lg:max-w-[320px]"
            onClick={() => setExpanded(true)}
            aria-label="Expand player"
          >
            {current.artwork && (
              <Artwork src={current.artwork} eager sizes="(max-width: 767px) 48px, 56px" className="h-12 w-12 flex-none rounded-xl object-cover md:h-14 md:w-14" />
            )}
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-semibold text-cream">
                {cleanTitle(current.title)}
              </span>
              <span className="block truncate text-[12px] text-fog">{creditLine(current)}</span>
            </span>
            {playing && <span className="hidden sm:block"><span aria-hidden="true" className="h-2 w-2 flex-none rounded-full bg-cobalt-bright" /></span>}
          </button>

          <div className="flex min-w-0 flex-none items-center gap-1 md:flex-1 md:flex-col md:gap-1.5">
            <div className="flex items-center gap-1 md:gap-2">
              <span className="hidden md:contents"><ShuffleButton /></span>
              <button className="icon-btn grid h-11 w-11" onClick={() => void prev()} aria-label="Previous" title="Previous">
                <SkipBack size={22} className="fill-current" />
              </button>
              <PlayButton />
              <button className="icon-btn h-11 w-11" onClick={() => void next()} aria-label="Next" title="Next">
                <SkipForward size={22} className="fill-current" />
              </button>
              <span className="hidden md:contents"><RepeatButton /></span>
              <span className="hidden md:contents">
                <button
                  className={`icon-btn h-11 w-11 ${queueOpen ? 'bg-cobalt/25 text-cobalt-bright' : ''}`}
                  onClick={() => setQueueOpen(!queueOpen)}
                  aria-label="Queue"
                  aria-pressed={queueOpen}
                >
                  <ListMusic size={20} />
                </button>
              </span>
            </div>
            <div className="hidden w-full max-w-xl md:block">
              <SeekBar />
            </div>
          </div>

          <div className="hidden flex-none items-center gap-1 opacity-70 transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 lg:flex xl:gap-2">
            <LyricsButton compact />
            <LikeButton />
            <VolumeControl />
            <button className="icon-btn h-11 w-11" onClick={() => setExpanded(true)} aria-label="Full screen player">
              <Maximize2 size={18} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}


