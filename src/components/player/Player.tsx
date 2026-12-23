import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines, ChevronDown, Download, Gauge, Heart, ListMusic, ListPlus, Loader2, Maximize2,
  Moon, Pause, Play, Radio, Repeat, Repeat1, Shuffle, SkipBack,
  SkipForward, Trash2, Volume2, VolumeX, X,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { QUALITY_KBPS, SPEEDS, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { cleanTitle, creditLine, fmtTime, fmtTotal } from '../../utils/format'
import { Artwork } from '../common/Artwork'
import { EqBars } from '../common/ui'
import { LyricsPanel } from './LyricsPanel'
import { useAuth } from '../../store/auth'
import { isAdminUser } from '../../services/admin'
import { downloadTrack } from '../../services/download'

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
        large ? 'h-16 w-16 sm:h-[72px] sm:w-[72px]' : 'h-11 w-11'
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
  const progress = usePlayer((s) => s.progress)
  const duration = usePlayer((s) => s.duration)
  const seek = usePlayer((s) => s.seek)
  const currentId = usePlayer((s) => s.current?.id)
  // Drag is tagged with its track: a drag value from the previous track
  // must never paint onto the next (derived, no effect reset needed).
  const [dragState, setDragState] = useState<{ id?: string; value: number } | null>(null)
  const drag = dragState && dragState.id === currentId ? dragState.value : null
  const setDrag = (v: number | null) =>
    setDragState(v == null ? null : { id: currentId, value: v })
  const value = drag ?? progress
  return (
    <div className="flex w-full items-center gap-2.5">
      {!compact && <span className="w-9 flex-none text-right text-[11px] tabular-nums text-fog sm:w-10">{fmtTime(value)}</span>}
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={Math.min(value, duration || 0)}
        style={useFill(value, duration)}
        aria-label="Seek"
        className="min-w-0 flex-1"
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={() => {
          if (drag != null) seek(drag)
          setDrag(null)
        }}
        onKeyUp={() => {
          if (drag != null) seek(drag)
          setDrag(null)
        }}
      />
      {!compact && <span className="w-9 flex-none text-[11px] tabular-nums text-fog sm:w-10">{fmtTime(duration)}</span>}
    </div>
  )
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
  const library = useLibrary()
  const toast = useUi((s) => s.toast)
  if (!current) return null
  const liked = library.isLiked(current)
  return (
    <button
      className="icon-btn h-11 w-11"
      aria-label={liked ? 'Unlike' : 'Like'}
      aria-pressed={liked}
      onClick={() => toast(library.toggleLike(current) ? 'Added to Liked Songs' : 'Removed from Liked Songs')}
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
  const progress = usePlayer((s) => s.progress)
  const duration = usePlayer((s) => s.duration)
  const next = usePlayer((s) => s.next)
  const prev = usePlayer((s) => s.prev)
  const setExpanded = usePlayer((s) => s.setExpanded)
  const queueOpen = usePlayer((s) => s.queueOpen)
  const setQueueOpen = usePlayer((s) => s.setQueueOpen)

  if (!current) return null
  const pct = duration > 0 ? (progress / duration) * 100 : 0

  return (
    <div className="fixed inset-x-0 bottom-[calc(68px+env(safe-area-inset-bottom))] z-50 px-2 md:bottom-0 md:px-0">
      <div className="relative overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-2xl shadow-black/70 backdrop-blur-xl md:rounded-none md:border-x-0 md:border-b-0">
        <div className="absolute left-0 top-0 h-[3px] bg-cobalt-bright md:hidden" style={{ width: `${pct}%` }} />
        <div className="mx-auto flex max-w-[1600px] items-center gap-2 px-3 py-2.5 md:gap-4 md:px-5 md:py-3">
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
              <button className="icon-btn grid h-11 w-11" onClick={() => void prev()} aria-label="Previous">
                <SkipBack size={22} className="fill-current" />
              </button>
              <PlayButton />
              <button className="icon-btn h-11 w-11" onClick={() => void next()} aria-label="Next">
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

          <div className="hidden flex-none items-center gap-2 md:flex">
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
  const setSleepTimer = usePlayer((s) => s.setSleepTimer)
  const setSpeed = usePlayer((s) => s.setSpeed)
  const startRadio = usePlayer((s) => s.startRadio)
  const speed = useSettings((s) => s.speed)
  const audioQuality = useSettings((s) => s.audioQuality)
  const isAdmin = useAuth((s) => isAdminUser(s.user))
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
              className={`lyr-bg-drift pointer-events-none fixed inset-0 h-full w-full object-cover transition-opacity duration-700 ${lyricsOpen ? 'opacity-45' : 'opacity-30'}`}
            />
          )}
          <div className="lyr-vignette pointer-events-none fixed inset-0" />
          <div aria-hidden className="pointer-events-none fixed left-1/2 top-[16%] h-72 w-72 -translate-x-1/2 rounded-full bg-cobalt/25 blur-[110px]" />
          <div
            className={`relative z-10 mx-auto flex w-full flex-col px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] sm:px-6 transition-[max-width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] sm:pb-10 ${
              lyricsOpen ? 'h-[100dvh] max-h-[100dvh] max-w-6xl overflow-hidden' : 'min-h-[100dvh] max-w-2xl'
            }`}
          >
            <div className="flex items-center justify-between">
              <button className="icon-btn h-11 w-11" onClick={() => setExpanded(false)} aria-label="Close player">
                <ChevronDown size={24} />
              </button>
              <p className="eyebrow">Now Playing</p>
              <div className="relative">
                <button
                  className={`icon-btn h-11 w-11 ${sleepEndsAt ? 'text-cobalt-bright' : ''}`}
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
                  ? 'grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)_auto] [grid-template-areas:"card"_"lyrics"_"controls"] md:grid-cols-[minmax(300px,400px)_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)] md:gap-x-12 md:[grid-template-areas:"card_lyrics"_"controls_lyrics"]'
                  : 'flex flex-1 flex-col'
              }
            >
            <div
              className={
                lyricsOpen
                  ? 'flex items-center gap-4 [grid-area:card] md:flex-col md:items-stretch md:gap-0'
                  : 'flex flex-col'
              }
            >
            <motion.img
              key={current.id}
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              src={current.artwork}
              alt=""
              className={`aspect-square flex-none rounded-[28px] object-cover shadow-2xl shadow-black/80 transition-[width,border-radius,margin] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                lyricsOpen
                  ? 'mt-3 w-16 rounded-[16px] md:mx-auto md:mt-6 md:w-[min(400px,100%,38dvh)] md:rounded-[28px]'
                  : 'mx-auto mt-4 w-[min(440px,86vw,46dvh)] sm:mt-6'
              }`}
            />

            <div
              className={`flex min-w-0 flex-1 items-start justify-between gap-4 ${
                lyricsOpen ? 'mt-3 md:mt-7 md:w-full' : 'mt-4 sm:mt-7'
              }`}
            >
              <div className="min-w-0">
                <h2
                  className={`line-clamp-2 font-display font-semibold leading-tight text-cream ${
                    lyricsOpen ? 'text-[19px] md:text-[30px]' : 'text-[24px] sm:text-[30px]'
                  }`}
                >
                  {cleanTitle(current.title)}
                </h2>
                <p className="mt-1 truncate text-[15px] text-silver">{creditLine(current)}</p>
              </div>
              <LikeButton size={23} />
            </div>

            </div>

            <AnimatePresence initial={false}>
              {lyricsOpen && (
                <motion.div
                  key={`lyrics-${current.id}`}
                  initial={{ opacity: 0, x: 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.18 } }}
                  transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                  className="flex min-h-0 flex-col overflow-hidden pt-2 [grid-area:lyrics] md:pt-6"
                >
                  <LyricsPanel track={current} />
                </motion.div>
              )}
            </AnimatePresence>

            <div className={lyricsOpen ? '[grid-area:controls]' : ''}>
            <div className="mt-3 sm:mt-2">
              <SeekBar />
            </div>

            <div className="mt-3 flex items-center justify-between gap-1 sm:mt-4">
              <ShuffleButton large />
              <button className="icon-btn h-12 w-12 sm:h-14 sm:w-14" onClick={() => void prev()} aria-label="Previous">
                <SkipBack size={30} className="fill-current" />
              </button>
              <PlayButton large />
              <button className="icon-btn h-12 w-12 sm:h-14 sm:w-14" onClick={() => void next()} aria-label="Next">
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
            <div className="relative mt-4 flex items-center justify-center gap-2.5 sm:mt-5">
              <LyricsButton onToggle={() => setLyricsOpen(!lyricsOpen)} />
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
                  <div className="absolute bottom-full left-0 z-10 mb-2 flex max-w-[calc(100vw-2.5rem)] gap-1 overflow-x-auto rounded-2xl border border-line bg-panel2 p-1.5 shadow-2xl sm:left-1/2 sm:-translate-x-1/2">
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
              {isAdmin && (
                <button
                  className="toggle-btn lg"
                  aria-label="Download song (admin)"
                  title="Download (admin only)"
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

  const renderRow = (t: (typeof queue)[number], i: number) => (
    <div
      key={`${t.id}-${i}`}
      draggable
      onDragStart={() => { dragFrom.current = i }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={() => {
        if (dragFrom.current != null && dragFrom.current !== i) {
          reorderQueue(dragFrom.current, i)
        }
        dragFrom.current = null
      }}
      className={`flex cursor-grab items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-white/[0.04] active:cursor-grabbing ${
        i === index ? 'bg-cobalt/[0.16]' : ''
      }`}
    >
      <button onClick={() => void jumpTo(i)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        {t.artwork && <Artwork src={t.artwork} className="h-11 w-11 flex-none rounded-lg object-cover" />}
        <span className="min-w-0">
          <span className={`block truncate text-[13px] font-semibold ${i === index ? 'text-cobalt-bright' : 'text-cream'}`}>
            {cleanTitle(t.title)}
          </span>
          <span className="block truncate text-[12px] text-fog">{creditLine(t)}</span>
        </span>
        {i === index && <EqBars />}
      </button>
      <span className="text-[12px] tabular-nums text-fog">{fmtTime(t.duration)}</span>
      {i !== index && (
        <button className="icon-btn h-10 w-10" onClick={() => removeFromQueue(i)} aria-label="Remove from queue">
          <Trash2 size={16} />
        </button>
      )}
    </div>
  )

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
            <div className="flex items-center justify-between px-5 pb-4 pt-[calc(1rem+env(safe-area-inset-top))]">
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
              </div>
              <button className="icon-btn h-11 w-11" onClick={() => setOpen(false)} aria-label="Close queue">
                <X size={20} />
              </button>
            </div>
            {queue.length > 0 && (
              <div className="flex gap-2 px-5 pb-3">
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
