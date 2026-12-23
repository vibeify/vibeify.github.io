import { Disc3, Download, Heart, ListPlus, Mic2, MoreHorizontal, Play, Plus, Radio, Share2, SkipForward } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Track } from '../../types'
import { searchRich } from '../../services/api/saavn'
import { albumTitleOf, cleanTitle, creditLine, fmtTime, leadArtist } from '../../utils/format'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { useUi } from '../../store/ui'
import { useAuth } from '../../store/auth'
import { isAdminUser } from '../../services/admin'
import { downloadTrack } from '../../services/download'
import { Artwork } from '../common/Artwork'
import { EqBars } from '../common/ui'

/** Warm the API cache so artist/album pages open instantly on click. */
export const prefetchArtist = (name: string) => {
  void searchRich(name, 18).catch(() => {})
}
export const prefetchAlbum = (title: string) => {
  void searchRich(title, 18).catch(() => {})
}

export function TrackMenu({ track, queue }: { track: Track; queue?: Track[] }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ x: number; y: number; up: boolean } | null>(null)
  const navigate = useNavigate()
  const ref = useRef<HTMLDivElement>(null)
  const player = usePlayer()
  const library = useLibrary()
  const ui = useUi()
  const isAdmin = useAuth((s) => isAdminUser(s.user))

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    const onScroll = () => setOpen(false)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  const item =
    'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-cream transition hover:bg-white/[0.06] min-h-[44px]'

  return (
    <div className="relative" ref={ref}>
      <button
        className="icon-btn h-10 w-10"
        aria-label={`More options for ${track.title}`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation()
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
          // Clamp inside the viewport (menu is 224px wide, ~470px tall):
          // open upward only when there is room, never off-screen on mobile.
          const menuH = Math.min(470, window.innerHeight - 16)
          const up = r.top > menuH && window.innerHeight - r.bottom < menuH
          setPos({
            x: Math.min(Math.max(r.right, 232), window.innerWidth - 8),
            y: up ? r.top : r.bottom,
            up,
          })
          setOpen((v) => !v)
        }}
      >
        <MoreHorizontal size={19} />
      </button>
      {open && (
        <div
          className={`fixed z-[95] max-h-[calc(100dvh-1rem)] w-56 -translate-x-full overflow-y-auto rounded-2xl border border-line bg-panel2 p-1.5 shadow-2xl shadow-black/70 ${
            pos?.up ? '-translate-y-full' : ''
          }`}
          style={pos ? { left: pos.x, top: pos.up ? pos.y - 6 : pos.y + 6 } : undefined}
        >
          <button className={item} onClick={() => { void player.playTrack(track, queue); setOpen(false) }}>
            <Play size={16} /> Play
          </button>
          <button className={item} onClick={() => { player.playNext(track); setOpen(false) }}>
            <SkipForward size={16} /> Play next
          </button>
          <button className={item} onClick={() => { player.addToQueue(track); setOpen(false) }}>
            <ListPlus size={16} /> Add to queue
          </button>
          <button className={item} onClick={() => { ui.openPlaylistPicker(track); setOpen(false) }}>
            <Plus size={16} /> Add to playlist
          </button>
          <button
            className={item}
            onClick={() => {
              const added = library.toggleLike(track)
              ui.toast(added ? 'Added to Liked Songs' : 'Removed from Liked Songs')
              setOpen(false)
            }}
          >
            <Heart size={16} className={library.isLiked(track) ? 'fill-current text-cobalt-bright' : ''} />
            {library.isLiked(track) ? 'Unlike' : 'Like'}
          </button>
          <button
            className={item}
            onClick={() => { setOpen(false); void player.startRadio(track) }}
          >
            <Radio size={16} /> Start radio
          </button>
          {isAdmin && (
            <button
              className={item}
              onClick={() => { setOpen(false); void downloadTrack(track) }}
            >
              <Download size={16} /> Download (admin)
            </button>
          )}
          <div className="mx-2 my-1 border-t border-line" />
          <button
            className={item}
            onClick={() => {
              setOpen(false)
              navigate(`/album/${encodeURIComponent(albumTitleOf(track))}`)
            }}
          >
            <Disc3 size={16} /> Go to album
          </button>
          <button
            className={item}
            onClick={() => {
              setOpen(false)
              navigate(`/artist/${encodeURIComponent(leadArtist(track))}`)
            }}
          >
            <Mic2 size={16} /> Go to artist
          </button>
          <button
            className={item}
            onClick={() => {
              setOpen(false)
              const url = `${window.location.origin}${window.location.pathname}#/album/${encodeURIComponent(albumTitleOf(track))}`
              const text = `${cleanTitle(track.title)} — ${creditLine(track)} on VIBEIFY`
              if (navigator.share) {
                navigator.share({ title: text, text, url }).catch(() => {})
              } else if (navigator.clipboard?.writeText) {
                navigator.clipboard
                  .writeText(url)
                  .then(() => ui.toast('Link copied'))
                  .catch(() => ui.toast('Could not copy link'))
              } else {
                ui.toast('Sharing not supported here')
              }
            }}
          >
            <Share2 size={16} /> Share
          </button>
        </div>
      )}
    </div>
  )
}

export function TrackCard({ track, queue, reason }: { track: Track; queue?: Track[]; reason?: string }) {
  const player = usePlayer()
  const isCurrent = player.current?.id === track.id
  return (
    <article className="group w-[148px] flex-none snap-start sm:w-[160px] md:w-[190px]">
      <div className="card-art relative aspect-square overflow-hidden rounded-2xl bg-panel">
        {track.artwork ? (
          <Artwork
            src={track.artwork}
            className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.06]"
          />
        ) : (
          <div className="grid h-full place-items-center font-display text-4xl text-fog">V</div>
        )}
        <button
          aria-label={`Play ${track.title}`}
          onClick={() => void player.playTrack(track, queue)}
          className="play-fab absolute bottom-3 right-3 grid h-12 w-12 translate-y-2 place-items-center rounded-full bg-cream text-ink opacity-0 shadow-xl shadow-black/60 hover:scale-105"
        >
          <Play size={20} className="ml-0.5 fill-current" />
        </button>
        {isCurrent && player.playing && (
          <span className="absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-1.5 backdrop-blur">
            <EqBars />
          </span>
        )}
      </div>
      <div className="mt-3 flex items-start justify-between gap-1">
        <div className="min-w-0">
          <button
            onClick={() => void player.playTrack(track, queue)}
            className={`block w-full truncate text-left text-[14px] font-semibold leading-snug ${isCurrent ? 'text-cobalt-bright' : 'text-cream'}`}
          >
            {cleanTitle(track.title)}
          </button>
          <Link
            to={`/artist/${encodeURIComponent(leadArtist(track))}`}
            onMouseEnter={() => prefetchArtist(leadArtist(track))}
            onFocus={() => prefetchArtist(leadArtist(track))}
            className="block truncate text-[13px] text-fog transition hover:text-cream"
          >
            {creditLine(track)}
          </Link>
          {reason && (
            <span className="mt-1.5 inline-block max-w-full truncate rounded-full border border-cobalt/40 bg-cobalt/[0.14] px-2 py-0.5 text-[10px] font-semibold text-cobalt-bright">
              {reason}
            </span>
          )}
        </div>
        <TrackMenu track={track} queue={queue} />
      </div>
    </article>
  )
}

export function TrackRow({
  track, queue, index, onRemove, reason,
}: {
  track: Track
  queue?: Track[]
  index?: number
  onRemove?: () => void
  reason?: string
}) {
  const player = usePlayer()
  const library = useLibrary()
  const ui = useUi()
  const isCurrent = player.current?.id === track.id
  const liked = library.isLiked(track)
  return (
    <div
      className={`group flex items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-white/[0.04] ${isCurrent ? 'bg-cobalt/[0.14]' : ''}`}
    >
      {index != null && (
        <span className="w-6 flex-none text-center text-[13px] font-medium text-fog">
          {isCurrent && player.playing ? <EqBars /> : index + 1}
        </span>
      )}
      <button
        onClick={() => void player.playTrack(track, queue)}
        className="relative h-12 w-12 flex-none overflow-hidden rounded-lg bg-panel"
        aria-label={`Play ${track.title}`}
      >
        {track.artwork && <Artwork src={track.artwork} className="h-full w-full object-cover" />}
        <span className="absolute inset-0 grid place-items-center bg-black/45 opacity-0 transition group-hover:opacity-100">
          <Play size={17} className="fill-current text-cream" />
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <button
          onClick={() => void player.playTrack(track, queue)}
          className={`block w-full truncate text-left text-[14px] font-semibold ${isCurrent ? 'text-cobalt-bright' : 'text-cream'}`}
        >
          {cleanTitle(track.title)}
        </button>
        <Link
          to={`/artist/${encodeURIComponent(leadArtist(track))}`}
          onMouseEnter={() => prefetchArtist(leadArtist(track))}
          onFocus={() => prefetchArtist(leadArtist(track))}
          className="block truncate text-[13px] text-fog hover:text-cream"
        >
          {creditLine(track)}
        </Link>
        {reason && (
          <span className="mt-1 inline-block max-w-full truncate rounded-full border border-cobalt/40 bg-cobalt/[0.14] px-2 py-0.5 text-[10px] font-semibold text-cobalt-bright">
            {reason}
          </span>
        )}
      </div>
      <button
        className="icon-btn h-10 w-10"
        aria-label={liked ? 'Unlike' : 'Like'}
        aria-pressed={liked}
        onClick={() => {
          const added = library.toggleLike(track)
          ui.toast(added ? 'Added to Liked Songs' : 'Removed from Liked Songs')
        }}
      >
        <Heart size={18} className={liked ? 'fill-current text-cobalt-bright' : ''} />
      </button>
      <span className="hidden w-10 flex-none text-right text-[13px] tabular-nums text-fog sm:block">
        {fmtTime(track.duration)}
      </span>
      {onRemove ? (
        <button className="icon-btn h-10 w-10 text-[13px] font-semibold" onClick={onRemove} aria-label="Remove from playlist">
          ✕
        </button>
      ) : (
        <TrackMenu track={track} queue={queue} />
      )}
    </div>
  )
}
