import { ArrowDown, ArrowUp, Ban, Check, Disc3, Download, HardDriveDownload, Heart, Loader2, ListPlus, Mic2, MoreHorizontal, Pause, Play, Plus, Radio, Share2, SkipForward, Trash2 } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Track } from '../../types'
import { albumTitleOf, cleanTitle, creditLine, fmtTime, leadArtist } from '../../utils/format'
import { shareTrack } from '../../utils/share'
import { useLibrary } from '../../store/library'
import { useRecommendation } from '../../store/recommendation'
import { usePlayer } from '../../store/player'
import { useUi } from '../../store/ui'
import { useAuth } from '../../store/auth'
import { isAdminUser } from '../../services/admin'
import { downloadTrack } from '../../services/download'
import { removeOffline, saveOffline, useOffline } from '../../services/offline'
import { useSiteConfig } from '../../store/siteConfig'
import { Artwork } from '../common/Artwork'
import { prefetchArtist, prefetchStream } from '../../utils/prefetch'
import { cvCard, cvRow, cvRowReason, sameTrack, sameTrackList } from './renderHelpers'


/** Open-menu body: the only place menu store subscriptions exist. */
function TrackMenuBody({
  track, queue, onRemove, removeLabel, onMoveUp, onMoveDown,
  pos, setPos, menuRef, anchorRef, rootRef, close,
}: {
  track: Track
  queue?: Track[]
  onRemove?: () => void
  removeLabel: string
  onMoveUp?: () => void
  onMoveDown?: () => void
  pos: { x: number; y: number; up: boolean } | null
  setPos: (fn: (p: { x: number; y: number; up: boolean } | null) => { x: number; y: number; up: boolean } | null) => void
  menuRef: React.RefObject<HTMLDivElement | null>
  anchorRef: React.RefObject<{ top: number; bottom: number; right: number } | null>
  rootRef: React.RefObject<HTMLDivElement | null>
  close: () => void
}) {
  const navigate = useNavigate()
  const player = usePlayer.getState()
  const library = useLibrary.getState()
  const ui = useUi.getState()
  const liked = useLibrary((st) => st.isLiked(track))
  const notInterested = useRecommendation((st) => st.isNotInterested(track))
  const isAdmin = useAuth((s) => isAdminUser(s.user))
  const downloadForAll = useSiteConfig((s) => s.downloadForAll)
  const canDownload = isAdmin || downloadForAll
  const offlineSaved = useOffline((st) => Boolean(st.items[track.id]))
  const offlineProgress = useOffline((st) => st.downloading[track.id])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', onDown)
    const onScroll = () => close()
    window.addEventListener('scroll', onScroll, true)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      close()
      rootRef.current?.querySelector('button')?.focus()
    }
    document.addEventListener('keydown', onKey)
    const onResize = () => close()
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [close, rootRef])

  // Measure the real menu (items vary: download/move/remove rows) and
  // clamp it fully inside the viewport before paint — the old fixed
  // 470px estimate left bottom items off-screen on phones (~640px real).
  useLayoutEffect(() => {
    if (!menuRef.current || !anchorRef.current) return
    const a = anchorRef.current
    const h = menuRef.current.offsetHeight
    const w = menuRef.current.offsetWidth
    const up = a.top > h + 14 && window.innerHeight - a.bottom < h + 14
    const y = up
      ? Math.max(8, a.top - h - 6)
      : Math.min(a.bottom + 6, Math.max(8, window.innerHeight - h - 8))
    const x = Math.min(Math.max(a.right, w + 8), window.innerWidth - 8)
    setPos((p) => (p && Math.abs(p.x - x) < 1 && Math.abs(p.y - y) < 1 && p.up === up ? p : { x, y, up }))
  }, [canDownload, onRemove, onMoveUp, onMoveDown, menuRef, anchorRef, setPos])

  const item =
    'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-cream transition hover:bg-white/[0.06] min-h-[44px]'

  return (
      <div
        ref={menuRef}
        role="menu"
        aria-label={`Options for ${cleanTitle(track.title)}`}
        className={`fixed z-[95] max-h-[calc(100dvh-1rem)] w-[min(14rem,calc(100vw-1rem))] -translate-x-full overflow-y-auto rounded-2xl border border-line bg-panel2 p-1.5 shadow-2xl shadow-black/70 ${
          ''
        }`}
        style={pos ? { left: pos.x, top: pos.y } : undefined}
      >
        <button role="menuitem" className={item} onClick={() => { void player.playTrack(track, queue); close() }}>
          <Play size={16} /> Play
        </button>
        <button role="menuitem" className={item} onClick={() => { player.playNext(track); close() }}>
          <SkipForward size={16} /> Play next
        </button>
        <button role="menuitem" className={item} onClick={() => { player.addToQueue(track); close() }}>
          <ListPlus size={16} /> Add to queue
        </button>
        <button role="menuitem" className={item} onClick={() => { ui.openPlaylistPicker(track); close() }}>
          <Plus size={16} /> Add to playlist
        </button>
        <button
          className={item}
          onClick={() => {
            const added = library.toggleLike(track)
            ui.toast(added ? 'Added to Liked Songs' : 'Removed from Liked Songs')
            close()
          }}
        >
          <Heart size={16} className={liked ? 'fill-current text-cobalt-bright' : ''} />
          {liked ? 'Unlike' : 'Like'}
        </button>
        <button
          className={item}
          onClick={() => { close(); void player.startRadio(track) }}
        >
          <Radio size={16} /> Start radio
        </button>
        <button
          role="menuitem"
          className={item}
          aria-pressed={notInterested}
          onClick={() => {
            const hidden = useRecommendation.getState().toggleNotInterested(track)
            ui.toast(hidden ? 'Not interested — we will show less like this' : 'Restored — this can be recommended again')
            close()
          }}
        >
          <Ban size={16} className={notInterested ? 'text-cobalt-bright' : ''} />
          {notInterested ? 'Undo not interested' : 'Not interested'}
        </button>
        {(
          <button
            role="menuitem"
            className={item}
            onClick={() => { close(); void (offlineSaved ? removeOffline(track.id) : saveOffline(track)) }}
          >
            {offlineProgress != null ? (
              <><Loader2 size={16} className="animate-spin" /> Saving offline{offlineProgress >= 0 ? ` · ${Math.round(offlineProgress * 100)}%` : '…'}</>
            ) : offlineSaved ? (
              <><Check size={16} className="text-cobalt-bright" /> Saved offline · Remove</>
            ) : (
              <><HardDriveDownload size={16} /> Save offline</>
            )}
          </button>
        )}
        {canDownload && (
          <button
            className={item}
            onClick={() => { close(); void downloadTrack(track) }}
          >
            <Download size={16} /> Download
          </button>
        )}
        {(onMoveUp || onMoveDown || onRemove) && (
          <>
            <div className="mx-2 my-1 border-t border-line" />
            {onMoveUp && (
              <button role="menuitem" className={item} onClick={() => { onMoveUp(); close() }}>
                <ArrowUp size={16} /> Move up
              </button>
            )}
            {onMoveDown && (
              <button role="menuitem" className={item} onClick={() => { onMoveDown(); close() }}>
                <ArrowDown size={16} /> Move down
              </button>
            )}
            {onRemove && (
              <button role="menuitem" className={item} onClick={() => { onRemove(); close() }}>
                <Trash2 size={16} /> {removeLabel}
              </button>
            )}
          </>
        )}
        <div className="mx-2 my-1 border-t border-line" />
        <button
          className={item}
          onClick={() => {
            close()
            navigate(`/album/${encodeURIComponent(albumTitleOf(track))}`)
          }}
        >
          <Disc3 size={16} /> Go to album
        </button>
        <button
          className={item}
          onClick={() => {
            close()
            navigate(`/artist/${encodeURIComponent(leadArtist(track))}`)
          }}
        >
          <Mic2 size={16} /> Go to artist
        </button>
        <button
          className={item}
          onClick={() => {
            close()
            void shareTrack(track, ui.toast)
          }}
        >
          <Share2 size={16} /> Share
        </button>
      </div>
  )
}

export const TrackMenu = memo(function TrackMenu({
  track, queue, onRemove, removeLabel = 'Remove from playlist', onMoveUp, onMoveDown,
}: {
  track: Track
  queue?: Track[]
  onRemove?: () => void
  removeLabel?: string
  onMoveUp?: () => void
  onMoveDown?: () => void
}) {
  // Closed menus (the overwhelming majority in a long list) hold no
  // store subscriptions at all: liked/not-interested/admin/offline
  // selectors and the document listeners live in TrackMenuBody, which
  // only mounts while this menu is open. Previously every row/card
  // carried 6 zustand subscriptions, each re-run on every store change.
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ x: number; y: number; up: boolean } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const anchorRef = useRef<{ top: number; bottom: number; right: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])

  return (
    <div className="relative" ref={ref}>
      <button
        className="icon-btn h-11 w-11"
        aria-label={`More options for ${cleanTitle(track.title)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation()
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
          anchorRef.current = { top: r.top, bottom: r.bottom, right: r.right }
          // First-paint estimate only; useLayoutEffect then measures the
          // real menu height and clamps it inside the viewport.
          const menuH = Math.min(640, window.innerHeight - 16)
          const up = r.top > menuH && window.innerHeight - r.bottom < menuH
          const top = up
            ? Math.max(8, r.top - menuH - 6)
            : Math.min(r.bottom + 6, window.innerHeight - menuH - 8)
          setPos({
            x: Math.min(Math.max(r.right, 232), window.innerWidth - 8),
            y: Math.max(8, top),
            up,
          })
          setOpen((v) => !v)
        }}
      >
        <MoreHorizontal size={19} />
      </button>
      {open && (
        <TrackMenuBody
          track={track}
          queue={queue}
          onRemove={onRemove}
          removeLabel={removeLabel}
          onMoveUp={onMoveUp}
          onMoveDown={onMoveDown}
          pos={pos}
          setPos={setPos}
          menuRef={menuRef}
          anchorRef={anchorRef}
          rootRef={ref}
          close={close}
        />
      )}
    </div>
  )
}, (a, b) =>
  sameTrack(a.track, b.track) && sameTrackList(a.queue, b.queue) &&
  a.removeLabel === b.removeLabel &&
  !!a.onRemove === !!b.onRemove && !!a.onMoveUp === !!b.onMoveUp && !!a.onMoveDown === !!b.onMoveDown)

export const TrackCard = memo(function TrackCard({ track, queue, reason }: { track: Track; queue?: Track[]; reason?: string }) {
  const isCurrent = usePlayer((st) => st.current?.id === track.id)
  const playing = usePlayer((st) => st.current?.id === track.id && st.playing)
  // Stable callbacks: inline closures changed identity every render,
  // defeating memo for the card's buttons/menu subtree.
  const togglePlay = useCallback(() => {
    const p = usePlayer.getState()
    if (p.current?.id === track.id) void p.toggle()
    else void p.playTrack(track, queue)
  }, [track, queue])
  const hoverPrefetch = useCallback(() => prefetchStream(track), [track])
  // cleanTitle/creditLine/leadArtist are regex work; once per render,
  // not 3-4x across aria-labels, links and text.
  const title = cleanTitle(track.title)
  const lead = leadArtist(track)
  return (
    <article onMouseEnter={hoverPrefetch} style={cvCard} className="group w-[148px] flex-none snap-start sm:w-[160px] md:w-[190px]">
      <div className="card-art relative aspect-square overflow-hidden rounded-2xl bg-panel">
        <button
          type="button"
          aria-label={`${playing ? 'Pause' : 'Play'} ${title}`}
          onClick={togglePlay}
          className="absolute inset-0 h-full w-full"
        >
          {track.artwork ? (
            <Artwork
              src={track.artwork}
              sizes="(max-width: 639px) 148px, (max-width: 767px) 160px, 190px"
              className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.06]"
            />
          ) : (
            <span aria-hidden="true" className="grid h-full place-items-center font-display text-4xl text-fog">V</span>
          )}
        </button>
        <span
          aria-hidden="true"
          className="play-fab pointer-events-none absolute bottom-3 right-3 grid h-12 w-12 translate-y-2 place-items-center rounded-full bg-cream text-ink opacity-0 shadow-xl shadow-black/60"
        >
          {playing ? <Pause size={20} className="fill-current" /> : <Play size={20} className="ml-0.5 fill-current" />}
        </span>
        {playing && (
          <span className="absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#f2f0e9]">
            Playing
          </span>
        )}
      </div>
      <div className="mt-3 flex items-start justify-between gap-1">
        <div className="min-w-0">
          <button
            onClick={togglePlay}
            aria-label={`${playing ? 'Pause' : 'Play'} ${title}`}
            className={`block min-h-[24px] w-full truncate py-0.5 text-left text-[14px] font-semibold leading-snug ${isCurrent ? 'text-[#8fb0e8]' : 'text-cream'}`}
          >
            {title}
          </button>
          <Link
            to={`/artist/${encodeURIComponent(lead)}`}
            onMouseEnter={() => prefetchArtist(lead)}
            onFocus={() => prefetchArtist(lead)}
            className="block truncate py-1 text-[13px] text-fog transition hover:text-cream"
          >
            {creditLine(track)}
          </Link>
          {reason && (
            <span className="mt-1.5 inline-block max-w-full truncate rounded-full border border-cobalt/40 bg-cobalt/[0.14] px-2 py-0.5 text-[10px] font-semibold text-[#8fb0e8]">
              {reason}
            </span>
          )}
        </div>
        <TrackMenu track={track} queue={queue} />
      </div>
    </article>
  )
}, (a, b) =>
  sameTrack(a.track, b.track) && sameTrackList(a.queue, b.queue) && a.reason === b.reason)

export const TrackRow = memo(function TrackRow({
  track, queue, index, onRemove, removeLabel, onMoveUp, onMoveDown, reason,
}: {
  track: Track
  queue?: Track[]
  index?: number
  onRemove?: () => void
  removeLabel?: string
  onMoveUp?: () => void
  onMoveDown?: () => void
  reason?: string
}) {
  const isCurrent = usePlayer((st) => st.current?.id === track.id)
  const playing = usePlayer((st) => st.current?.id === track.id && st.playing)
  const liked = useLibrary((st) => st.isLiked(track))
  const togglePlay = useCallback(() => {
    const p = usePlayer.getState()
    if (p.current?.id === track.id) void p.toggle()
    else void p.playTrack(track, queue)
  }, [track, queue])
  const hoverPrefetch = useCallback(() => prefetchStream(track), [track])
  const onLike = useCallback(() => {
    const added = useLibrary.getState().toggleLike(track)
    useUi.getState().toast(added ? 'Added to Liked Songs' : 'Removed from Liked Songs')
  }, [track])
  const title = cleanTitle(track.title)
  const lead = leadArtist(track)
  return (
    <div
      onMouseEnter={hoverPrefetch}
      style={reason ? cvRowReason : cvRow}
      className={`group flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition sm:gap-3 sm:px-3 hover:bg-white/[0.04] ${isCurrent ? 'bg-cobalt/[0.14]' : ''}`}
    >
      {index != null && (
        <span className="hidden w-6 flex-none text-center text-[13px] font-medium text-fog sm:block">
          {playing ? <Pause size={14} className="mx-auto fill-current text-cobalt-bright" /> : index + 1}
        </span>
      )}
      <button
        onClick={togglePlay}
        className="relative h-12 w-12 flex-none overflow-hidden rounded-lg bg-panel"
        aria-label={`${playing ? 'Pause' : 'Play'} ${title}`}
      >
        {track.artwork ? (
          <Artwork src={track.artwork} sizes="48px" className="h-full w-full object-cover" />
        ) : (
          <span aria-hidden="true" className="grid h-full place-items-center font-display text-lg text-fog">V</span>
        )}
        <span aria-hidden="true" className={`absolute inset-0 grid place-items-center bg-black/45 transition ${playing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
          {playing ? <Pause size={17} className="fill-current text-cream" /> : <Play size={17} className="fill-current text-cream" />}
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <button
          onClick={togglePlay}
          aria-label={`${playing ? 'Pause' : 'Play'} ${title}`}
          className={`block w-full truncate py-0.5 text-left text-[14px] font-semibold ${isCurrent ? 'text-[#8fb0e8]' : 'text-cream'}`}
        >
          {title}
        </button>
        <Link
          to={`/artist/${encodeURIComponent(lead)}`}
          onMouseEnter={() => prefetchArtist(lead)}
          onFocus={() => prefetchArtist(lead)}
          className="block truncate py-0.5 text-[13px] text-fog hover:text-cream"
        >
          {creditLine(track)}
        </Link>
        {reason && (
          <span className="mt-1 inline-block max-w-full truncate rounded-full border border-cobalt/40 bg-cobalt/[0.14] px-2 py-0.5 text-[10px] font-semibold text-[#8fb0e8]">
            {reason}
          </span>
        )}
      </div>
      <button
        className="icon-btn h-11 w-11 flex-none"
        aria-label={`${liked ? 'Unlike' : 'Like'} ${title}`}
        aria-pressed={liked}
        onClick={onLike}
      >
        <Heart size={18} className={liked ? 'fill-current text-cobalt-bright' : ''} />
      </button>
      <span className="hidden w-10 flex-none text-right text-[13px] tabular-nums text-fog sm:block">
        {fmtTime(track.duration)}
      </span>
      <TrackMenu
        track={track}
        queue={queue}
        onRemove={onRemove}
        removeLabel={removeLabel}
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
      />
    </div>
  )
}, (a, b) =>
  sameTrack(a.track, b.track) && sameTrackList(a.queue, b.queue) &&
  a.index === b.index && a.reason === b.reason && a.removeLabel === b.removeLabel &&
  !!a.onRemove === !!b.onRemove && !!a.onMoveUp === !!b.onMoveUp && !!a.onMoveDown === !!b.onMoveDown)
