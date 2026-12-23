import { Heart, Pause, Play, Share2 } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Artwork } from '../components/common/Artwork'
import { Breadcrumbs, PageShell } from '../components/common/ui'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import type { Track } from '../types'
import { fmtTime } from '../utils/format'
import { shareTrack } from '../utils/share'

/** Shared-song landing page (#/track/<id>?t=&a=&art=). Tries to start
 *  playback; if the browser blocks autoplay the song sits ready in the
 *  player and one tap on Play starts it. */
export default function TrackPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const player = usePlayer()
  const library = useLibrary()
  const toast = useUi((s) => s.toast)
  const started = useRef('')

  const track: Track | null = useMemo(() => {
    if (!id) return null
    const art = params.get('art') || ''
    return {
      id,
      title: (params.get('t') || 'Shared song').slice(0, 200),
      artist: (params.get('a') || 'VIBEIFY').slice(0, 200),
      duration: Math.max(0, Math.min(3600, Number(params.get('d')) || 0)),
      artwork: art.startsWith('https://') ? art : '',
    }
  }, [id, params])

  useEffect(() => {
    if (!track) return
    document.title = `${track.title} — ${track.artist} | VIBEIFY`
    const meta = document.querySelector('meta[property="og:title"]')
    meta?.setAttribute('content', `${track.title} — ${track.artist} on VIBEIFY`)
    if (started.current !== track.id) {
      started.current = track.id
      void usePlayer.getState().playTrack(track, [track])
    }
  }, [track])

  if (!track) {
    return (
      <PageShell>
        <div className="px-5 pt-10 md:px-8">
          <h1 className="font-display text-4xl font-semibold text-cream">Song not found</h1>
          <Link to="/" className="btn-cobalt mt-6 inline-flex min-h-[48px] items-center rounded-full px-6 text-sm font-bold">
            Go home
          </Link>
        </div>
      </PageShell>
    )
  }

  const isCurrent = player.current?.id === track.id
  const playing = isCurrent && player.playing
  const liked = library.isLiked(track)

  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: track.title }]} />
      <div className="relative overflow-hidden px-5 pb-10 pt-6 md:px-8">
        {track.artwork && (
          <img
            src={track.artwork}
            alt=""
            aria-hidden
            className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-3xl"
          />
        )}
        <div className="relative flex flex-col items-center text-center">
          <p className="eyebrow">Shared with you</p>
          {track.artwork ? (
            <Artwork
              src={track.artwork}
              className="mt-6 aspect-square w-64 max-w-[80vw] rounded-[28px] object-cover shadow-2xl shadow-black/70 sm:w-80"
            />
          ) : (
            <div className="mt-6 grid aspect-square w-64 max-w-[80vw] place-items-center rounded-[28px] bg-panel font-display text-7xl text-fog sm:w-80">
              V
            </div>
          )}
          <h1 className="mt-7 max-w-2xl font-display text-[34px] font-semibold leading-[1.05] text-cream sm:text-[46px]">
            {track.title}
          </h1>
          <p className="mt-2 text-[15px] text-fog">
            {track.artist}
            {track.duration > 0 && ` · ${fmtTime(track.duration)}`}
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              className="btn-primary flex min-h-[54px] items-center gap-2.5 rounded-full px-8 text-sm font-bold"
              onClick={() =>
                playing ? player.toggle() : isCurrent ? player.toggle() : void player.playTrack(track, [track])
              }
            >
              {playing ? <Pause size={19} className="fill-current" /> : <Play size={19} className="fill-current" />}
              {playing ? 'Pause' : 'Play song'}
            </button>
            <button
              className={`icon-btn h-[54px] w-[54px] border border-line bg-panel ${liked ? 'text-cobalt-bright' : ''}`}
              aria-label={liked ? 'Unlike' : 'Like'}
              title={liked ? 'Unlike' : 'Like'}
              onClick={() => toast(library.toggleLike(track) ? 'Added to Liked Songs' : 'Removed from Liked Songs')}
            >
              <Heart size={20} className={liked ? 'fill-current' : ''} />
            </button>
            <button
              className="icon-btn h-[54px] w-[54px] border border-line bg-panel"
              aria-label="Share song"
              title="Share song"
              onClick={() => void shareTrack(track, toast)}
            >
              <Share2 size={20} />
            </button>
          </div>
          {!playing && (
            <p className="mt-4 text-[13px] text-fog">Tap Play — the song is ready in your player.</p>
          )}
        </div>
      </div>
    </PageShell>
  )
}
