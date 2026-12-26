// Full-screen player + queue drawer, split out of Player.tsx so the
// entry chunk carries only the mini player bar. Layout lazy-mounts
// this on first expand/queue open and keeps it mounted afterwards,
// so framer-motion + lyrics code load only when actually opened.

import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, ChevronUp, Download, GripVertical, ListMusic, ListPlus, Check, HardDriveDownload, Loader2, Maximize2, Minimize2, PartyPopper, Radio, Share2, SkipBack, MoreVertical, SkipForward, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { usePlayer } from '../../store/player'
import { AUDIO_QUALITIES, SPEEDS, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { cleanTitle, creditLine, fmtTime, fmtTotal, hiResArtwork } from '../../utils/format'
import { shareTrack } from '../../utils/share'
import { Artwork } from '../common/Artwork'
import { LyricsPanel } from './LyricsPanel'
import { useAuth } from '../../store/auth'
import { isAdminUser } from '../../services/admin'
import { downloadTrack } from '../../services/download'
import { removeOffline, saveOffline, useOffline } from '../../services/offline'
import { useSiteConfig } from '../../store/siteConfig'
import { AdSlot } from '../common/AdSlot'
import { useModalFocus } from '../../hooks/useModalFocus'
import { PlayButton, SeekBar, PlayerArtwork, PlayerBackdrop, VolumeControl, LikeButton, ShuffleButton, RepeatButton, LyricsButton } from './Player'
import { haptic, usePopoverDismiss } from './playerShared'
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
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = usePopoverDismiss(moreOpen, () => setMoreOpen(false))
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
  if (!expanded && (sleepOpen || speedOpen || moreOpen)) {
    setSleepOpen(false)
    setSpeedOpen(false)
    setMoreOpen(false)
  }
  // Esc closes an open popover first, then the player; Tab is trapped.
  const panelRef = useModalFocus<HTMLDivElement>(
    expanded && !!current,
    () => {
      if (sleepOpen || speedOpen || moreOpen) {
        setSleepOpen(false)
        setSpeedOpen(false)
        setMoreOpen(false)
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
          <div aria-hidden className="pointer-events-none fixed -left-32 top-[8%] h-96 w-96 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(52,84,161,0.32), transparent)' }} />
          <div aria-hidden className="pointer-events-none fixed -right-24 bottom-[4%] h-80 w-80 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(74,111,196,0.22), transparent)' }} />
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
              <span className="h-11 w-11 flex-none" aria-hidden />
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
            </div>
            {/* Action row: lyrics / volume / speed / radio */}
            <div className={`player-actions relative ${lyricsOpen ? 'mt-3' : 'mt-4 sm:mt-5'}`}>
              <LyricsButton onToggle={() => setLyricsOpen(!lyricsOpen)} />
              <VolumeControl full />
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
              {/* Clean song card: everything else lives in one More menu */}
              <div className="relative" ref={moreRef}>
                <button className="toggle-btn lg" aria-label="More options" title="More options"
                  aria-haspopup="menu" aria-expanded={moreOpen}
                  onClick={() => { setMoreOpen((v) => !v); setSleepOpen(false); setSpeedOpen(false) }}>
                  <MoreVertical size={21} strokeWidth={2.1} />
                </button>
                {moreOpen && (
                  <div role="menu" aria-label="More options" className="absolute bottom-full right-0 z-20 mb-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-panel2 p-1.5 shadow-2xl">
                    {[
                      { label: 'Queue', icon: <ListMusic size={18} />, fn: () => setQueueOpen(true) },
                      { label: 'Share song', icon: <Share2 size={18} />, fn: () => void shareTrack(current, useUi.getState().toast) },
                      { label: sessionLabel?.startsWith('Radio') ? sessionLabel : 'Start radio', icon: <Radio size={18} />, fn: () => void startRadio(current) },
                      { label: offlineSaved ? 'Remove offline download' : 'Save offline', icon: offlineProgress != null ? <Loader2 size={18} className="animate-spin" /> : offlineSaved ? <Check size={18} /> : <HardDriveDownload size={18} />, fn: () => void (offlineSaved ? removeOffline(current.id) : saveOffline(current)) },
                      ...(fullscreenSupported ? [{ label: isFullscreen ? 'Exit full screen' : 'Full screen', icon: isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />, fn: toggleFullscreen }] : []),
                    ].map((item) => (
                      <button key={item.label} role="menuitem"
                        className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-cream transition hover:bg-white/[0.06]"
                        onClick={() => { setMoreOpen(false); item.fn() }}>
                        {item.icon}{item.label}
                      </button>
                    ))}
                    <p className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.18em] text-fog">Playback speed</p>
                    <div className="flex gap-1 px-1.5 pb-1">
                      {SPEEDS.map((rate) => (
                        <button key={rate} onClick={() => setSpeed(rate)} aria-pressed={speed === rate}
                          className={`min-h-[40px] flex-1 rounded-lg text-[12px] font-bold transition ${speed === rate ? 'bg-cobalt text-cream' : 'text-fog hover:bg-white/[0.06] hover:text-cream'}`}>
                          {rate}×
                        </button>
                      ))}
                    </div>
                    <p className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.18em] text-fog">Sleep timer{sleepLeftLabel ? ` · ${sleepLeftLabel}` : ''}</p>
                    <div className="grid grid-cols-4 gap-1 px-1.5 pb-1.5">
                      {[5, 15, 30, 60].map((m) => (
                        <button key={m} onClick={() => { setSleepTimer(m); setMoreOpen(false) }}
                          className="min-h-[40px] rounded-lg text-[12px] font-bold text-fog transition hover:bg-white/[0.06] hover:text-cream">
                          {m}m
                        </button>
                      ))}
                      <button onClick={() => { setSleepAtTrackEnd(true); setMoreOpen(false) }}
                        className="col-span-2 min-h-[40px] rounded-lg text-[12px] font-bold text-fog transition hover:bg-white/[0.06] hover:text-cream">End of track</button>
                      {(sleepEndsAt || sleepAtTrackEnd) && (
                        <button onClick={() => { setSleepTimer(null); setMoreOpen(false) }}
                          className="col-span-2 min-h-[40px] rounded-lg text-[12px] font-bold text-red-300 transition hover:bg-white/[0.06]">Turn off</button>
                      )}
                    </div>
                  </div>
                )}
              </div>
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
        // Long queues: skip layout/paint for off-screen rows.
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 64px',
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
                  className={`mt-2 inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-full px-3 text-[12px] font-bold transition active:scale-[0.97] ${smartQueue ? 'bg-cobalt text-cream' : 'border border-line bg-ink text-fog hover:text-cream'}`}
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
                  className="btn-cobalt flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[12px] font-bold sm:px-4 sm:text-[13px]"
                >
                  <ListPlus size={16} /> Save as playlist
                </button>
                <button
                  onClick={() => { setOpen(false); navigate('/party') }}
                  className="flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-amber-300/40 bg-amber-400/10 px-2 text-[12px] font-bold text-amber-200 transition active:scale-[0.97] sm:px-4 sm:text-[13px]"
                >
                  <PartyPopper size={16} /> Listen Together
                </button>
                <button
                  onClick={clearQueue}
                  className="flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-ink px-2 text-[12px] font-bold text-cream transition hover:border-[#b3402f] active:scale-[0.97] sm:px-4 sm:text-[13px]"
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
