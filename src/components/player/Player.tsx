import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines, ChevronDown, ChevronUp, Download, Gauge, GripVertical, Heart, ListMusic, ListPlus,
  Loader2, Maximize2, Moon, Pause, Play, Radio, Repeat, Repeat1, Share2, Shuffle, SkipBack,
  SkipForward, Trash2, Volume2, VolumeX, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { QUALITY_KBPS, SPEEDS, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { cleanTitle, creditLine, fmtTime, fmtTotal } from '../../utils/format'
import { shareTrack } from '../../utils/share'
import { Artwork } from '../common/Artwork'
import { EqBars } from '../common/ui'
import { LyricsPanel } from './LyricsPanel'
import { useAuth } from '../../store/auth'
import { isAdminUser } from '../../services/admin'
import { downloadTrack } from '../../services/download'
import { useSiteConfig } from '../../store/siteConfig'
import { AdSlot } from '../common/AdSlot'
import { engine } from '../../services/audio/engine'

/** Tiny haptic tick where supported (Android Chrome); silent elsewhere. */
function haptic(ms = 8) {
  try { navigator.vibrate?.(ms) } catch { /* unsupported */ }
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

function SeekBar({ compact = false }: { compact?: boolean }) {
  const duration = usePlayer((s) => s.duration)
  const seek = usePlayer((s) => s.seek)
  const currentId = usePlayer((s) => s.current?.id)
  const inputRef = useRef<HTMLInputElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const [dragState, setDragState] = useState<{ id?: string; value: number } | null>(null)
  const drag = dragState && dragState.id === currentId ? dragState.value : null
  const dragRef = useRef<number | null>(null)
  dragRef.current = drag
  // Paint progress straight to DOM via rAF: no React re-render per frame.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const el = inputRef.current
      if (el && dragRef.current == null) {
        const t = engine.audio.currentTime || 0
        el.value = String(Math.min(t, duration || 0))
        el.style.setProperty('--fill', `${duration > 0 ? Math.min(100, (t / duration) * 100) : 0}%`)
        if (timeRef.current) timeRef.current.textContent = fmtTime(t)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [duration, currentId])
  const setDrag = (v: number | null) =>
    setDragState(v == null ? null : { id: currentId, value: v })
  const value = drag ?? engine.audio.currentTime ?? 0
  return (
    <div className="flex w-full items-center gap-2.5">
      {!compact && <span ref={timeRef} className="w-9 flex-none text-right text-[11px] tabular-nums text-fog sm:w-10">{fmtTime(value)}</span>}
      <input
        ref={inputRef}
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        defaultValue={0}
        style={useFill(value, duration)}
        aria-label="Seek"
        className="min-w-0 flex-1"
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={() => { if (drag != null) seek(drag); setDrag(null) }}
        onKeyUp={() => { if (drag != null) seek(drag); setDrag(null) }}
      />
      {!compact && <span className="w-9 flex-none text-[11px] tabular-nums text-fog sm:w-10">{fmtTime(duration)}</span>}
    </div>
  )
}

/** Mobile progress line painted via rAF transform, zero re-renders. */
function MobileProgress() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const d = engine.audio.duration
      const pct = Number.isFinite(d) && d > 0 ? engine.audio.currentTime / d : 0
      if (ref.current) ref.current.style.transform = `scaleX(${Math.min(1, Math.max(0, pct))})`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <div ref={ref} className="absolute left-0 top-0 h-[3px] w-full origin-left bg-cobalt-bright md:hidden" style={{ transform: 'scaleX(0)' }} />
}

function VolumeControl() {
  const volume = usePlayer((s) => s.volume)
  const muted = usePlayer((s) => s.muted)
  const setVolume = usePlayer((s) => s.setVolume)
  const toggleMute = usePlayer((s) => s.toggleMute)
  return (
    <div className="hidden items-center gap-1 lg:flex">
      <button className="icon-btn h-10 w-10" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
        {muted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        style={useFill(muted ? 0 : volume, 1)}
        aria-label="Volume"
        className="w-24"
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
    <div className="fixed inset-x-0 bottom-[calc(68px+env(safe-area-inset-bottom))] z-50 px-2 md:bottom-0 md:px-0">
      <div
        className="group relative overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-2xl shadow-black/70 transition-shadow duration-300 md:rounded-none md:border-x-0 md:border-b-0 md:hover:shadow-[0_-12px_44px_rgba(52,84,161,0.28)]"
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
            className="flex min-w-0 flex-1 items-center gap-3 text-left md:max-w-[320px]"
            onClick={() => setExpanded(true)}
            aria-label="Expand player"
          >
            {current.artwork && (
              <Artwork src={current.artwork} eager className="h-12 w-12 flex-none rounded-xl object-cover md:h-14 md:w-14" />
            )}
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-semibold text-cream">
                {cleanTitle(current.title)}
              </span>
              <span className="block truncate text-[12px] text-fog">{creditLine(current)}</span>
            </span>
            {playing && <span className="hidden sm:block"><EqBars /></span>}
          </button>

          <div className="flex flex-none items-center gap-1 md:flex-1 md:flex-col md:gap-1.5">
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

          <div className="hidden flex-none items-center gap-2 opacity-70 transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 md:flex">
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
  const sleepAtTrackEnd = usePlayer((s) => s.sleepAtTrackEnd)
  const setSleepAtTrackEnd = usePlayer((s) => s.setSleepAtTrackEnd)
  const setSleepTimer = usePlayer((s) => s.setSleepTimer)
  const setSpeed = usePlayer((s) => s.setSpeed)
  const startRadio = usePlayer((s) => s.startRadio)
  const speed = useSettings((s) => s.speed)
  const audioQuality = useSettings((s) => s.audioQuality)
  const isAdmin = useAuth((s) => isAdminUser(s.user))
  const downloadForAll = useSiteConfig((s) => s.downloadForAll)
  const canDownload = isAdmin || downloadForAll
  const [sleepOpen, setSleepOpen] = useState(false)
  const lyricsOpen = usePlayer((s) => s.lyricsOpen)
  const setLyricsOpen = usePlayer((s) => s.setLyricsOpen)
  const [speedOpen, setSpeedOpen] = useState(false)

  return (
    <AnimatePresence>
      {expanded && current && (
        <motion.div
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 32, stiffness: 260 }}
          className={`fixed inset-0 z-[80] bg-ink ${lyricsOpen ? 'overflow-hidden' : 'overflow-y-auto'}`}
          role="dialog"
          aria-modal="true"
          aria-label="Now playing"
        >
          {current.artwork && (
            <img
              src={current.artwork}
              alt=""
              className={`lyr-bg-drift pointer-events-none fixed inset-0 h-full w-full object-cover transition-opacity duration-700 ${lyricsOpen ? 'opacity-[0.62]' : 'opacity-30'}`}
            />
          )}
          <div className="lyr-vignette pointer-events-none fixed inset-0" />
          <div aria-hidden className="lyr-atmosphere pointer-events-none fixed inset-0" />
          <div aria-hidden className="pointer-events-none fixed -left-32 top-[8%] h-96 w-96 rounded-full bg-cobalt/30 blur-[130px]" />
          <div aria-hidden className="pointer-events-none fixed -right-24 bottom-[4%] h-80 w-80 rounded-full bg-cobalt-bright/20 blur-[120px]" />
          <div
            className={`relative z-10 mx-auto flex w-full flex-col px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-6 sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pt-[calc(1rem+env(safe-area-inset-top))] transition-[max-width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] sm:pb-10 ${
              lyricsOpen ? 'h-[100dvh] max-h-[100dvh] max-w-7xl overflow-hidden md:px-10 lg:px-14' : 'min-h-[100dvh] max-w-2xl'
            }`}
          >
            <div className="flex items-center justify-between">
              <button className="icon-btn h-11 w-11" onClick={() => setExpanded(false)} aria-label="Close player">
                <ChevronDown size={24} />
              </button>
              <p className="eyebrow">{lyricsOpen ? 'Lyrics' : 'Now Playing'}</p>
              <div className="relative">
                <button
                  className={`icon-btn h-11 w-11 ${sleepEndsAt || sleepAtTrackEnd ? 'text-cobalt-bright' : ''}`}
                  onClick={() => setSleepOpen((v) => !v)}
                  aria-label="Sleep timer"
                >
                  <Moon size={20} />
                </button>
                {sleepOpen && (
                  <div className="absolute right-0 top-full z-10 mt-1 w-44 rounded-2xl border border-line bg-panel2 p-1.5 shadow-2xl">
                    {[5, 15, 30, 60].map((m) => (
                      <button
                        key={m}
                        className="block min-h-[44px] w-full rounded-lg px-3 text-left text-sm font-medium text-cream hover:bg-white/[0.06]"
                        onClick={() => { setSleepTimer(m); setSleepOpen(false) }}
                      >
                        {m} minutes
                      </button>
                    ))}
                    <button
                      className="block min-h-[44px] w-full rounded-lg px-3 text-left text-sm font-medium text-cream hover:bg-white/[0.06]"
                      onClick={() => { setSleepAtTrackEnd(true); setSleepOpen(false) }}
                    >
                      End of track
                    </button>
                    <button
                      className="block min-h-[44px] w-full rounded-lg px-3 text-left text-sm font-medium text-cream hover:bg-white/[0.06]"
                      onClick={() => { setSleepTimer(null); setSleepOpen(false) }}
                    >
                      Off
                    </button>
                  </div>
                )}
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
                <img src={current.artwork} alt="" aria-hidden className="lyr-art-glow pointer-events-none absolute inset-0 hidden h-full w-full rounded-[32px] object-cover md:block" />
              )}
              <motion.img
                key={current.id}
                initial={{ opacity: 0, scale: 0.94, y: 16 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                src={current.artwork}
                alt=""
                className={`relative aspect-square object-cover transition-[width,border-radius] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  lyricsOpen
                    ? 'lyr-artwork w-14 rounded-[14px] sm:w-16 sm:rounded-[16px] md:w-full md:rounded-[32px]'
                    : 'w-full rounded-[28px] shadow-2xl shadow-black/80'
                }`}
              />
              {lyricsOpen && current.artwork && (
                <img src={current.artwork} alt="" aria-hidden className="lyr-art-reflection pointer-events-none absolute left-0 top-full hidden w-full rounded-[32px] object-cover md:block" />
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
            {/* Action row: lyrics / speed / radio */}
            <div className={`player-actions relative ${lyricsOpen ? 'mt-3' : 'mt-4 sm:mt-5'}`}>
              <LyricsButton onToggle={() => setLyricsOpen(!lyricsOpen)} />
              <button className="toggle-btn lg" aria-label="Share song" title="Share song"
                onClick={() => current && void shareTrack(current, useUi.getState().toast)}>
                <Share2 size={20} strokeWidth={2.1} />
              </button>
              <div className="relative">
                <button
                  className="toggle-btn lg"
                  data-active={speed !== 1}
                  aria-label={`Playback speed ${speed}×`}
                  aria-expanded={speedOpen}
                  title="Playback speed"
                  onClick={() => setSpeedOpen((v) => !v)}
                >
                  <Gauge size={21} strokeWidth={2.1} />
                  {speed !== 1 && <span className="badge-one">{speed}×</span>}
                </button>
                {speedOpen && (
                  <div className="absolute bottom-full right-0 z-10 mb-2 flex max-w-[calc(100vw-2.5rem)] gap-1 overflow-x-auto rounded-2xl border border-line bg-panel2 p-1.5 shadow-2xl sm:left-1/2 sm:-translate-x-1/2">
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
                aria-label="Start radio from this song"
                title="Start radio"
                onClick={() => void startRadio(current)}
              >
                <Radio size={21} strokeWidth={2.1} />
              </button>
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
              VIBEIFY · {QUALITY_KBPS[audioQuality]} KBPS
            </p>
            {!lyricsOpen && <AdSlot placement="player" className="mt-5 text-left" />}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function QueueDrawer() {
  const open = usePlayer((s) => s.queueOpen)
  const setOpen = usePlayer((s) => s.setQueueOpen)
  const queue = usePlayer((s) => s.queue)
  const index = usePlayer((s) => s.index)
  const jumpTo = usePlayer((s) => s.jumpTo)
  const removeFromQueue = usePlayer((s) => s.removeFromQueue)
  const reorderQueue = usePlayer((s) => s.reorderQueue)
  const clearQueue = usePlayer((s) => s.clearQueue)
  const saveQueueAsPlaylist = usePlayer((s) => s.saveQueueAsPlaylist)
  const dragFrom = useRef<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const toast = useUi((s) => s.toast)
  // Touch swipe-left to remove (per-row offset, current track excluded).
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
        {t.artwork && <Artwork src={t.artwork} className="h-11 w-11 flex-none rounded-lg object-cover" />}
        <span className="min-w-0">
          <span className={`block truncate text-[13px] font-semibold ${isCurrent ? 'text-cobalt-bright' : 'text-cream'}`}>
            {cleanTitle(t.title)}
          </span>
          <span className="block truncate text-[12px] text-fog">{creditLine(t)}</span>
        </span>
        {isCurrent && <EqBars />}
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
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 300 }}
            className="fixed bottom-[calc(144px+env(safe-area-inset-bottom))] right-0 top-0 z-[86] flex w-full max-w-sm flex-col border-b border-l border-line bg-panel shadow-2xl shadow-black/60 md:bottom-[104px] md:rounded-bl-[28px]"
            aria-label="Queue"
          >
            <div className="flex items-center justify-between px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-5 sm:pb-4 sm:pt-[calc(1rem+env(safe-area-inset-top))]">
              <div>
                <p className="eyebrow">Up Next</p>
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
              </div>
              <button className="icon-btn h-11 w-11" onClick={() => setOpen(false)} aria-label="Close queue">
                <X size={20} />
              </button>
            </div>
            {queue.length > 0 && (
              <div className="flex gap-2 px-4 pb-3 sm:px-5">
                <button
                  onClick={saveQueueAsPlaylist}
                  className="btn-cobalt flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-bold"
                >
                  <ListPlus size={16} /> Save as playlist
                </button>
                <button
                  onClick={clearQueue}
                  className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-line bg-ink px-4 text-[13px] font-bold text-cream transition hover:border-[#b3402f] active:scale-[0.97]"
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
