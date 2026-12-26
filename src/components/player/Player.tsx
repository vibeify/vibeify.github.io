import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronDown, ChevronUp, Download, Gauge, GripVertical, Heart, ListMusic, ListPlus,
  Check, HardDriveDownload, Loader2, Maximize2, Minimize2, Moon, PartyPopper, Pause, Play, Radio, Repeat, Repeat1, Share2, Shuffle, SkipBack,
  AudioLines, Music2, SkipForward, Sparkles, Trash2, Volume2, VolumeX, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { AUDIO_QUALITIES, SPEEDS, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { artworkSrcSet, cleanTitle, creditLine, fmtTime, fmtTotal, hiResArtwork } from '../../utils/format'
import { shareTrack } from '../../utils/share'
import { Artwork } from '../common/Artwork'
import { LyricsPanel } from './LyricsPanel'
import { useAuth } from '../../store/auth'
import { isAdminUser } from '../../services/admin'
import { downloadTrack } from '../../services/download'
import { removeOffline, saveOffline, useOffline } from '../../services/offline'
import { useSiteConfig } from '../../store/siteConfig'
import { AdSlot } from '../common/AdSlot'
import { engine } from '../../services/audio/engine'
import { useModalFocus } from '../../hooks/useModalFocus'

/** Tiny haptic tick where supported (Android Chrome); silent elsewhere. */
function haptic(ms = 8) {
  try { navigator.vibrate?.(ms) } catch { /* unsupported */ }
}

/**
 * Outside-click + Escape dismissal for the sleep/speed popovers.
 * Attach the returned ref to the wrapper holding trigger + popover.
 * Escape also returns focus to the trigger button.
 */
function usePopoverDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  }, [close])
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      // If this runs before the full player's dialog handler, the
      // popover closes alone; if after, the dialog handler has
      // already closed the popover instead of the player.
      e.stopImmediatePropagation()
      closeRef.current()
      ref.current
        ?.querySelector<HTMLElement>('button[aria-expanded]')
        ?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  return ref
}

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

function PlayButton({ large = false }: { large?: boolean }) {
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

function SeekBar({ compact = false }: { compact?: boolean }) {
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
function PlayerArtwork({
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
function PlayerBackdrop({ src, trackId, lyricsOpen }: { src?: string; trackId: string; lyricsOpen: boolean }) {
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

function VolumeControl({ full = false }: { full?: boolean }) {
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const setVolume = usePlayer((s) => s.setVolume)
  const toggleMute = usePlayer((s) => s.toggleMute)
  return (
    <div className={full ? 'flex items-center gap-1' : 'hidden items-center gap-1 lg:flex'}>
      <button
        className={full ? 'toggle-btn lg' : 'icon-btn h-10 w-10'}
        data-active={muted || volume === 0}
        onClick={toggleMute}
        aria-label={muted ? 'Unmute' : 'Mute'}
        aria-pressed={muted}
        title={muted ? 'Unmute' : 'Mute'}
      >
        {muted || volume === 0 ? <VolumeX size={full ? 21 : 19} strokeWidth={2.1} /> : <Volume2 size={full ? 21 : 19} strokeWidth={2.1} />}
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

function LikeButton({ size = 19 }: { size?: number }) {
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


export function FullPlayer() {
  const expanded = usePlayer((s) => s.expanded)
  const setExpanded = usePlayer((s) => s.setExpanded)
  const current = usePlayer((s) => s.current)
  const next = usePlayer((s) => s.next)
  const prev = usePlayer((s) => s.prev)
  const setQueueOpen = usePlayer((s) => s.setQueueOpen)
  const sleepEndsAt = usePlayer((s) => s.sleepEndsAt)
  const sleepStartedAt = usePlayer((s) => s.sleepStartedAt)
  const sleepAtTrackEnd = usePlayer((s) => s.sleepAtTrackEnd)
  const setSleepAtTrackEnd = usePlayer((s) => s.setSleepAtTrackEnd)
  const setSleepTimer = usePlayer((s) => s.setSleepTimer)
  const setSpeed = usePlayer((s) => s.setSpeed)
  const startRadio = usePlayer((s) => s.startRadio)
  const sessionLabel = usePlayer((s) => s.sessionLabel)
  const [sleepNow, setSleepNow] = useState(() => Date.now())
  useEffect(() => {
    // FullPlayer stays mounted while collapsed: only tick (1s, the
    // label's precision) while it is actually on screen. The 0ms
    // refresh makes the label exact on reopen, not up to 1s stale.
    if (!sleepEndsAt || !expanded) return
    const first = setTimeout(() => setSleepNow(Date.now()), 0)
    const t = setInterval(() => setSleepNow(Date.now()), 1000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [sleepEndsAt, expanded])
  // Cap at the set duration: a stale mount-time clock made a fresh
  // 15 min timer read 15:20 until the first tick.
  const sleepLeftSec = sleepEndsAt
    ? Math.max(0, Math.min(
        Math.ceil((sleepEndsAt - sleepNow) / 1000),
        sleepStartedAt ? Math.ceil((sleepEndsAt - sleepStartedAt) / 1000) : Number.POSITIVE_INFINITY,
      ))
    : 0
  const sleepLeft = sleepLeftSec * 1000
  const sleepLeftLabel = sleepAtTrackEnd
    ? 'End of track'
    : sleepEndsAt
      ? `${Math.floor(sleepLeft / 60000)}:${String(Math.floor((sleepLeft % 60000) / 1000)).padStart(2, '0')} left`
      : null
  const speed = useSettings((s) => s.speed)
  const audioQuality = useSettings((s) => s.audioQuality)
  const isAdmin = useAuth((s) => isAdminUser(s.user))
  const downloadForAll = useSiteConfig((s) => s.downloadForAll)
  const canDownload = isAdmin || downloadForAll
  const offlineSaved = useOffline((st) => (current ? Boolean(st.items[current.id]) : false))
  const offlineProgress = useOffline((st) => (current ? st.downloading[current.id] : undefined))
  const [sleepOpen, setSleepOpen] = useState(false)
  const lyricsOpen = usePlayer((s) => s.lyricsOpen)
  const setLyricsOpen = usePlayer((s) => s.setLyricsOpen)
  const [speedOpen, setSpeedOpen] = useState(false)
  const sleepRef = usePopoverDismiss(sleepOpen, () => setSleepOpen(false))
  const speedRef = usePopoverDismiss(speedOpen, () => setSpeedOpen(false))
  // True fullscreen (Fullscreen API) on top of the expanded player.
  // Hidden where unsupported (iPhone Safari has no element fullscreen).
  const [isFullscreen, setIsFullscreen] = useState(false)
  const fullscreenSupported =
    typeof document !== 'undefined' && !!document.documentElement.requestFullscreen
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  // Closing the player must not leave the app stuck in fullscreen.
  useEffect(() => {
    if (!expanded && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {})
    }
  }, [expanded])
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void panelRef.current?.requestFullscreen().catch(() => {})
  }
  // Never reopen the player with a stale popover still up
  // (adjust-state-during-render pattern, as in Layout).
  if (!expanded && (sleepOpen || speedOpen)) {
    setSleepOpen(false)
    setSpeedOpen(false)
  }
  // Esc closes an open popover first, then the player; Tab is trapped.
  const panelRef = useModalFocus<HTMLDivElement>(
    expanded && !!current,
    () => {
      if (sleepOpen || speedOpen) {
        setSleepOpen(false)
        setSpeedOpen(false)
      } else {
        setExpanded(false)
      }
    },
    { initialFocus: 'panel' },
  )

  return (
    <AnimatePresence>
      {expanded && current && (
        <motion.div
          ref={panelRef}
          tabIndex={-1}
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 32, stiffness: 260 }}
          className={`player-dark fixed inset-0 z-[80] bg-ink outline-none ${lyricsOpen ? 'overflow-hidden' : 'overflow-y-auto'}`}
          role="dialog"
          aria-modal="true"
          aria-label="Now playing"
        >
          <PlayerBackdrop src={current.artwork} trackId={current.id} lyricsOpen={lyricsOpen} />
          <div className="lyr-vignette pointer-events-none fixed inset-0" />
          <div aria-hidden className="lyr-atmosphere pointer-events-none fixed inset-0" />
          <div aria-hidden className="pointer-events-none fixed -left-32 top-[8%] h-96 w-96 rounded-full bg-cobalt/30 blur-[130px]" />
          <div aria-hidden className="pointer-events-none fixed -right-24 bottom-[4%] h-80 w-80 rounded-full bg-cobalt-bright/20 blur-[120px]" />
          <div
            className={`relative z-10 mx-auto flex w-full flex-col px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-6 sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pt-[calc(1rem+env(safe-area-inset-top))] transition-[max-width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] sm:pb-10 ${
              lyricsOpen ? 'h-[100dvh] max-h-[100dvh] max-w-7xl overflow-hidden md:px-10 lg:px-14' : 'min-h-[100dvh] max-w-2xl'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <button className="icon-btn h-11 w-11 flex-none" onClick={() => setExpanded(false)} aria-label="Close player">
                <ChevronDown size={24} />
              </button>
              <p className="eyebrow min-w-0 flex-1 truncate text-center">{lyricsOpen ? 'Lyrics' : sessionLabel || 'Now Playing'}</p>
              <div className="flex flex-none items-center gap-1">
              {fullscreenSupported && (
                <button
                  className="icon-btn h-11 w-11"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                  aria-pressed={isFullscreen}
                  title={isFullscreen ? 'Exit full screen' : 'Full screen'}
                >
                  {isFullscreen ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
                </button>
              )}
              <div className="relative" ref={sleepRef}>
                <button
                  className={`icon-btn h-11 w-11 ${sleepEndsAt || sleepAtTrackEnd ? 'text-cobalt-bright' : ''}`}
                  onClick={() => { setSleepOpen((v) => !v); setSpeedOpen(false) }}
                  aria-label={sleepLeftLabel ? `Sleep timer, ${sleepLeftLabel}` : 'Sleep timer'}
                  aria-haspopup="menu"
                  aria-expanded={sleepOpen}
                  title={sleepLeftLabel ? `Sleep timer · ${sleepLeftLabel}` : 'Sleep timer'}
                >
                  <Moon size={20} />
                  {sleepLeftLabel && <span className="badge-one">{sleepAtTrackEnd ? 'End' : `${Math.ceil(sleepLeft / 60000)}m`}</span>}
                </button>
                {sleepOpen && (
                  <div className="absolute right-0 top-full z-10 mt-1 w-56 rounded-2xl border border-line bg-panel2 p-2 shadow-2xl" role="menu" aria-label="Sleep timer">
                    <p className="px-2 pb-1.5 pt-1 text-[11px] font-bold uppercase tracking-[0.18em] text-fog">
                      Sleep timer{sleepLeftLabel ? ` · ${sleepLeftLabel}` : ''}
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[5, 10, 15, 30, 45, 60].map((m) => (
                        <button
                          key={m}
                          className="min-h-[44px] rounded-xl bg-white/[0.04] px-2 text-[13px] font-bold text-cream transition hover:bg-cobalt/30 active:scale-95"
                          onClick={() => { setSleepTimer(m); setSleepOpen(false) }}
                        >
                          {m} min
                        </button>
                      ))}
                    </div>
                    <button
                      className={`mt-1.5 flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-left text-sm font-semibold transition hover:bg-white/[0.06] ${sleepAtTrackEnd ? 'text-cobalt-bright' : 'text-cream'}`}
                      onClick={() => { setSleepAtTrackEnd(true); setSleepOpen(false) }}
                    >
                      End of track {sleepAtTrackEnd && <Check size={16} />}
                    </button>
                    {(sleepEndsAt || sleepAtTrackEnd) && (
                      <button
                        className="flex min-h-[44px] w-full items-center rounded-xl px-3 text-left text-sm font-semibold text-red-300 transition hover:bg-white/[0.06]"
                        onClick={() => { setSleepTimer(null); setSleepOpen(false) }}
                      >
                        Turn off
                      </button>
                    )}
                    <p className="px-2 pb-1 pt-1.5 text-[11px] leading-relaxed text-fog">Music fades out gently at the end.</p>
                  </div>
                )}
              </div>
              </div>
            </div>

            {/* Lyrics mode: song card left, lyrics right (md+).
                Mobile: thumb+title row, lyrics fill, controls bottom. */}
            <div
              className={
                lyricsOpen
                  ? 'grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)_auto] [grid-template-areas:"card"_"lyrics"_"controls"] md:grid-cols-[minmax(340px,440px)_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)] md:gap-x-10 lg:gap-x-16 md:[grid-template-areas:"card_lyrics"_"controls_lyrics"]'
                  : 'flex flex-1 flex-col'
              }
            >
            <div
              className={
                lyricsOpen
                  ? 'flex items-center gap-4 [grid-area:card] md:flex-col md:items-stretch md:justify-center md:gap-0'
                  : 'flex flex-col'
              }
            >
            <div className={`relative flex-none ${lyricsOpen ? 'mt-3 md:mx-auto md:mt-2 md:w-[min(430px,100%,38dvh)]' : 'mx-auto mt-3 w-[min(440px,84vw,42dvh)] sm:mt-6 sm:w-[min(440px,86vw,46dvh)]'}`}>
              {lyricsOpen && current.artwork && (
                <img src={hiResArtwork(current.artwork, 150)} alt="" aria-hidden decoding="async" referrerPolicy="no-referrer" draggable={false} fetchPriority="low" className="lyr-art-glow pointer-events-none absolute inset-0 hidden h-full w-full rounded-[32px] object-cover md:block" />
              )}
              <PlayerArtwork src={current.artwork} trackId={current.id} lyricsOpen={lyricsOpen} />
              {lyricsOpen && current.artwork && (
                <img src={hiResArtwork(current.artwork, 150)} alt="" aria-hidden decoding="async" referrerPolicy="no-referrer" draggable={false} fetchPriority="low" className="lyr-art-reflection pointer-events-none absolute left-0 top-full hidden w-full rounded-[32px] object-cover md:block" />
              )}
            </div>

            <div
              className={`flex min-w-0 flex-1 items-start justify-between gap-4 ${
                lyricsOpen ? 'mt-3 md:mt-6 md:w-full' : 'mt-4 sm:mt-7'
              }`}
            >
              <div className="min-w-0">
                <h2
                  className={`line-clamp-2 leading-[1.12] text-cream ${
                    lyricsOpen
                      ? 'text-[18px] font-extrabold tracking-[-0.02em] sm:text-[20px] md:mt-2 md:text-[32px]'
                      : 'font-display text-[24px] font-semibold sm:text-[30px]'
                  }`}
                >
                  {cleanTitle(current.title)}
                </h2>
                <p className="mt-0.5 truncate text-[13px] text-silver sm:mt-1 sm:text-[15px]">{creditLine(current)}</p>
              </div>
              <LikeButton size={23} />
            </div>

            </div>

            <AnimatePresence initial={false}>
              {lyricsOpen && (
                <motion.div
                  key={`lyrics-${current.id}`}
                  initial={{ opacity: 0, x: 32, y: 12 }}
                  animate={{ opacity: 1, x: 0, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.18 } }}
                  transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                  className="flex min-h-0 flex-col overflow-hidden pt-1 [grid-area:lyrics] md:pt-2"
                >
                  <LyricsPanel track={current} />
                </motion.div>
              )}
            </AnimatePresence>

            <div className={lyricsOpen ? 'lyr-controls min-w-0 [grid-area:controls]' : 'min-w-0'}>
            <div className={lyricsOpen ? 'mt-0' : 'mt-3 sm:mt-2'}>
              <SeekBar />
            </div>

            <div className="player-transport mt-2 sm:mt-4">
              <ShuffleButton large />
              <button className="icon-btn h-11 w-11 sm:h-14 sm:w-14" onClick={() => void prev()} aria-label="Previous">
                <SkipBack size={30} className="fill-current" />
              </button>
              <PlayButton large />
              <button className="icon-btn h-11 w-11 sm:h-14 sm:w-14" onClick={() => void next()} aria-label="Next">
                <SkipForward size={30} className="fill-current" />
              </button>
              <RepeatButton large />
              <button
                className="icon-btn h-11 w-11 sm:h-[52px] sm:w-[52px]"
                onClick={() => setQueueOpen(true)}
                aria-label="Queue"
              >
                <ListMusic size={23} />
              </button>
            </div>
            {/* Action row: lyrics / volume / speed / radio */}
            <div className={`player-actions relative ${lyricsOpen ? 'mt-3' : 'mt-4 sm:mt-5'}`}>
              <LyricsButton onToggle={() => setLyricsOpen(!lyricsOpen)} />
              <VolumeControl full />
              <button className="toggle-btn lg" aria-label="Share song" title="Share song"
                onClick={() => current && void shareTrack(current, useUi.getState().toast)}>
                <Share2 size={20} strokeWidth={2.1} />
              </button>
              <div className="relative" ref={speedRef}>
                <button
                  className="toggle-btn lg"
                  data-active={speed !== 1}
                  aria-label={`Playback speed ${speed}×`}
                  aria-haspopup="menu"
                  aria-expanded={speedOpen}
                  title="Playback speed"
                  onClick={() => { setSpeedOpen((v) => !v); setSleepOpen(false) }}
                >
                  <Gauge size={21} strokeWidth={2.1} />
                  {speed !== 1 && <span className="badge-one">{speed}×</span>}
                </button>
                {speedOpen && (
                  <div role="menu" aria-label="Playback speed" className="absolute bottom-full right-0 z-10 mb-2 flex max-w-[calc(100vw-2.5rem)] gap-1 overflow-x-auto rounded-2xl border border-line bg-panel2 p-1.5 shadow-2xl sm:left-1/2 sm:right-auto sm:-translate-x-1/2">
                    {SPEEDS.map((rate) => (
                      <button
                        key={rate}
                        onClick={() => { setSpeed(rate); setSpeedOpen(false) }}
                        aria-pressed={speed === rate}
                        className={`min-h-[44px] min-w-[48px] rounded-xl px-2 text-[13px] font-bold transition active:scale-95 ${
                          speed === rate ? 'bg-cobalt text-cream' : 'text-fog hover:bg-white/[0.06] hover:text-cream'
                        }`}
                      >
                        {rate}×
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                className="toggle-btn lg"
                data-active={sessionLabel?.startsWith('Radio') || false}
                aria-label="Start radio from this song"
                title={sessionLabel?.startsWith('Radio') ? sessionLabel : 'Start radio'}
                onClick={() => void startRadio(current)}
              >
                <Radio size={21} strokeWidth={2.1} />
              </button>
              {(
                <button
                  className="toggle-btn lg"
                  data-active={offlineSaved}
                  aria-label={offlineSaved ? 'Remove offline download' : 'Save offline'}
                  aria-pressed={offlineSaved}
                  title={offlineSaved ? 'Saved offline — tap to remove' : 'Save offline'}
                  onClick={() => void (offlineSaved ? removeOffline(current.id) : saveOffline(current))}
                >
                  {offlineProgress != null ? (
                    <Loader2 size={21} strokeWidth={2.1} className="animate-spin" />
                  ) : offlineSaved ? (
                    <Check size={21} strokeWidth={2.4} />
                  ) : (
                    <HardDriveDownload size={21} strokeWidth={2.1} />
                  )}
                  {offlineProgress != null && offlineProgress >= 0 && (
                    <span className="badge-one">{Math.round(offlineProgress * 100)}%</span>
                  )}
                </button>
              )}
              {canDownload && (
                <button
                  className="toggle-btn lg"
                  aria-label="Download song"
                  title="Download song"
                  onClick={() => void downloadTrack(current)}
                >
                  <Download size={21} strokeWidth={2.1} />
                </button>
              )}
            </div>
            </div>
            </div>
            <p className="mt-4 hidden text-center text-[11px] tracking-[0.3em] text-fog [@media(min-height:681px)]:block">
              VIBEIFY · {audioQuality === 'high' ? 'HD' : AUDIO_QUALITIES.find((q) => q.id === audioQuality)?.label}{offlineSaved ? ' · OFFLINE' : ''}
            </p>
            {!lyricsOpen && <AdSlot placement="player" className="mt-5 text-left" />}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function QueueDrawer() {
  const navigate = useNavigate()
  const sessionLabel = usePlayer((s) => s.sessionLabel)
  const open = usePlayer((s) => s.queueOpen)
  const setOpen = usePlayer((s) => s.setQueueOpen)
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const jumpTo = usePlayer((s) => s.jumpTo)
  const removeFromQueue = usePlayer((s) => s.removeFromQueue)
  const reorderQueue = usePlayer((s) => s.reorderQueue)
  const clearQueue = usePlayer((s) => s.clearQueue)
  const smartQueue = useSettings((s) => s.autoplaySimilar)
  const setSmartQueue = useSettings((s) => s.setAutoplaySimilar)
  const saveQueueAsPlaylist = usePlayer((s) => s.saveQueueAsPlaylist)
  const dragFrom = useRef<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const toast = useUi((s) => s.toast)
  // Touch swipe-left to remove (per-row offset, current track excluded).
  const panelRef = useModalFocus<HTMLElement>(open, () => setOpen(false), {
    initialFocus: 'panel',
  })
  const rowTouch = useRef<{ index: number; x: number; y: number } | null>(null)
  const [swipe, setSwipe] = useState<{ index: number; dx: number } | null>(null)
  const rowSwiped = useRef(false)

  const move = (i: number, dir: -1 | 1) => {
    const to = i + dir
    if (to < 0 || to >= queue.length || to === index) return
    reorderQueue(i, to)
  }

  const renderRow = (t: (typeof queue)[number], i: number) => {
    const isCurrent = i === index
    const dx = swipe?.index === i ? swipe.dx : 0
    return (
    <div
      key={`${t.id}-${i}`}
      draggable={!isCurrent}
      onDragStart={(e) => {
        dragFrom.current = i
        setDragging(i)
        e.dataTransfer.effectAllowed = 'move'
        try { e.dataTransfer.setData('text/plain', String(i)) } catch { /* Safari */ }
      }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragOver(i) }}
      onDragLeave={() => setDragOver((v) => (v === i ? null : v))}
      onDrop={(e) => {
        e.preventDefault()
        if (dragFrom.current != null && dragFrom.current !== i && dragFrom.current !== index) {
          reorderQueue(dragFrom.current, i)
          toast('Queue reordered')
        }
        dragFrom.current = null
        setDragOver(null)
        setDragging(null)
      }}
      onDragEnd={() => { dragFrom.current = null; setDragOver(null); setDragging(null) }}
      onTouchStart={(e) => {
        if (isCurrent) return
        const touch = e.touches[0]
        rowTouch.current = { index: i, x: touch.clientX, y: touch.clientY }
        rowSwiped.current = false
      }}
      onTouchMove={(e) => {
        const start = rowTouch.current
        if (!start || start.index !== i) return
        const touch = e.touches[0]
        const ddx = touch.clientX - start.x
        const ddy = touch.clientY - start.y
        if (ddx < -12 && Math.abs(ddx) > Math.abs(ddy) * 1.3) {
          rowSwiped.current = true
          setSwipe({ index: i, dx: Math.max(-96, ddx) })
        }
      }}
      onTouchEnd={() => {
        if (swipe?.index === i && swipe.dx < -72 && !isCurrent) {
          removeFromQueue(i)
          haptic(12)
          toast('Removed from queue')
        }
        rowTouch.current = null
        setSwipe(null)
      }}
      onClickCapture={(e) => {
        if (rowSwiped.current) {
          e.preventDefault()
          e.stopPropagation()
          rowSwiped.current = false
        }
      }}
      style={{
        transform: dx ? `translateX(${dx}px)` : undefined,
        transition: dx ? 'none' : 'transform 0.25s cubic-bezier(0.22,1,0.36,1), opacity 0.2s',
        touchAction: 'pan-y',
      }}
      className={`relative flex items-center gap-1 rounded-xl px-1.5 py-1.5 transition hover:bg-white/[0.04] sm:gap-1.5 sm:px-2 sm:py-2 ${
        isCurrent ? 'bg-cobalt/[0.16]' : ''
      } ${dragOver === i && dragging !== i ? 'shadow-[inset_0_2px_0_0_#5b82d6]' : ''} ${
        dragging === i ? 'opacity-45' : ''
      } ${dx < -40 ? 'bg-[#b3402f]/15' : ''}`}
    >
      {!isCurrent && (
        <span
          className="flex-none cursor-grab text-fog/60 active:cursor-grabbing"
          aria-hidden="true"
          title="Drag to reorder"
        >
          <GripVertical size={16} />
        </span>
      )}
      <button onClick={() => void jumpTo(i)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        {t.artwork && <Artwork src={t.artwork} sizes="44px" className="h-11 w-11 flex-none rounded-lg object-cover" />}
        <span className="min-w-0">
          <span className={`block truncate text-[13px] font-semibold ${isCurrent ? 'text-cobalt-bright' : 'text-cream'}`}>
            {cleanTitle(t.title)}
          </span>
          <span className="block truncate text-[12px] text-fog">{creditLine(t)}</span>
        </span>
        {isCurrent && <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full bg-cobalt-bright" />}
      </button>
      <span className="hidden text-[12px] tabular-nums text-fog sm:block">{fmtTime(t.duration)}</span>
      {!isCurrent && (
        <>
          <span className="flex flex-none flex-col">
            <button
              className="icon-btn queue-step"
              onClick={() => move(i, -1)}
              disabled={i === 0 || i - 1 === index}
              aria-label={`Move ${cleanTitle(t.title)} up in queue`}
              title="Move up"
            >
              <ChevronUp size={15} />
            </button>
            <button
              className="icon-btn queue-step"
              onClick={() => move(i, 1)}
              disabled={i === queue.length - 1 || i + 1 === index}
              aria-label={`Move ${cleanTitle(t.title)} down in queue`}
              title="Move down"
            >
              <ChevronDown size={15} />
            </button>
          </span>
          <button
            className="icon-btn h-11 w-11 flex-none"
            onClick={() => { removeFromQueue(i); toast('Removed from queue') }}
            aria-label="Remove from queue"
            title="Remove (or swipe left)"
          >
            <Trash2 size={16} />
          </button>
        </>
      )}
    </div>
    )
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-x-0 top-0 bottom-[calc(144px+env(safe-area-inset-bottom))] z-[85] bg-black/55 md:bottom-[104px]"
            onClick={() => setOpen(false)}
          />
          <motion.aside
            ref={panelRef}
            tabIndex={-1}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 300 }}
            className="fixed bottom-[calc(144px+env(safe-area-inset-bottom))] right-0 top-0 z-[86] flex w-full max-w-sm flex-col border-b border-l border-line bg-panel shadow-2xl shadow-black/60 outline-none md:bottom-[104px] md:rounded-bl-[28px]"
            role="dialog"
            aria-modal="true"
            aria-label="Queue"
          >
            <div className="flex items-center justify-between px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-5 sm:pb-4 sm:pt-[calc(1rem+env(safe-area-inset-top))]">
              <div>
                <p className="eyebrow max-w-[220px] truncate">{sessionLabel || 'Up Next'}</p>
                <h3 className="font-display text-[22px] font-semibold text-cream">Queue</h3>
                <p className="mt-0.5 text-[12px] text-fog">
                  {Math.max(0, queue.length - index - 1)}{' '}
                  {queue.length - index - 1 === 1 ? 'song' : 'songs'} up next
                  {(() => {
                    const total = queue.slice(index + 1).reduce((s, x) => s + (x.duration || 0), 0)
                    return total > 0 ? ` · ${fmtTotal(total)}` : ''
                  })()}
                </p>
                <p className="mt-1 text-[11px] text-fog/80">Drag or use arrows to reorder · swipe left to remove</p>
                <button
                  onClick={() => { setSmartQueue(!smartQueue); toast(!smartQueue ? 'Smart Queue on — similar songs will be added' : 'Smart Queue off') }}
                  aria-pressed={smartQueue}
                  className={`mt-2 inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-[12px] font-bold transition active:scale-[0.97] ${smartQueue ? 'bg-cobalt text-cream' : 'border border-line bg-ink text-fog hover:text-cream'}`}
                >
                  <Sparkles size={13} /> Smart Queue {smartQueue ? 'On' : 'Off'}
                </button>
              </div>
              <button className="icon-btn h-11 w-11" onClick={() => setOpen(false)} aria-label="Close queue">
                <X size={20} />
              </button>
            </div>
            {queue.length > 0 && (
              <div className="flex gap-2 px-4 pb-3 sm:px-5">
                <button
                  onClick={saveQueueAsPlaylist}
                  className="btn-cobalt flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-[12px] font-bold sm:px-4 sm:text-[13px]"
                >
                  <ListPlus size={16} /> Save as playlist
                </button>
                <button
                  onClick={() => { setOpen(false); navigate('/party') }}
                  className="flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/10 px-2 text-[12px] font-bold text-amber-200 transition active:scale-[0.97] sm:px-4 sm:text-[13px]"
                >
                  <PartyPopper size={16} /> Listen Together
                </button>
                <button
                  onClick={clearQueue}
                  className="flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border border-line bg-ink px-2 text-[12px] font-bold text-cream transition hover:border-[#b3402f] active:scale-[0.97] sm:px-4 sm:text-[13px]"
                >
                  <Trash2 size={16} /> Clear queue
                </button>
              </div>
            )}
            <div className="flex-1 overflow-y-auto px-3 pb-6">
              {!queue.length && <p className="px-2 py-8 text-center text-sm text-fog">Queue is empty. Play something.</p>}
              {queue.length > 0 && index >= 0 && (
                <>
                  <p className="px-2 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.18em] text-fog">Now playing</p>
                  {renderRow(queue[index], index)}
                </>
              )}
              {index + 1 < queue.length && (
                <>
                  <p className="px-2 pb-1 pt-4 text-[11px] font-bold uppercase tracking-[0.18em] text-fog">
                    Up next · {queue.length - index - 1}
                  </p>
                  {queue.slice(index + 1).map((t, k) => renderRow(t, index + 1 + k))}
                </>
              )}
              {index > 0 && (
                <>
                  <p className="px-2 pb-1 pt-4 text-[11px] font-bold uppercase tracking-[0.18em] text-fog/70">
                    Previously played
                  </p>
                  <div className="opacity-45">
                    {queue.slice(0, index).map((t, i) => renderRow(t, i))}
                  </div>
                </>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}
