import { Heart, Pause, Play, Share2 } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { TrackRow } from '../components/cards/TrackCard'
import { Artwork } from '../components/common/Artwork'
import { TrackShareRow } from '../components/common/Growth'
import { Breadcrumbs, ErrorState, PageShell, Section, TrackRowSkeletons } from '../components/common/ui'
import { useTracks } from '../hooks/useTracks'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import type { Track } from '../types'
import { cleanTitle, dedupe, displayArtist, fmtTime, hiResArtwork, sameSong } from '../utils/format'
import { shareTrack } from '../utils/share'

/** Shared-song landing page (#/track/<id>?t=&a=&art=). Tries to start
 *  playback; if the browser blocks autoplay the song sits ready in the
 *  player and one tap on Play starts it. */
export default function TrackPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const currentId = usePlayer((s) => s.current?.id)
  const playerPlaying = usePlayer((s) => s.playing)
  const toggle = usePlayer((s) => s.toggle)
  const playTrack = usePlayer((s) => s.playTrack)
  const toggleLike = useLibrary((s) => s.toggleLike)
  const toast = useUi((s) => s.toast)
  const started = useRef('')

  const track: Track | null = useMemo(() => {
    // Catalog ids are short alphanumeric tokens; anything else is a
    // broken or tampered link — never auto-play it.
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return null
    const art = params.get('art') || ''
    // Only artwork hosts the CSP allows — anything else would be blocked
    // by the browser and render as a broken image.
    let artwork = ''
    try {
      const parsed = new URL(art)
      const host = parsed.hostname
      if (
        parsed.protocol === 'https:' &&
        /(^|\.)(saavncdn\.com|dzcdn\.net|mzstatic\.com|googleusercontent\.com|coverartarchive\.org|audius\.co)$/.test(host)
      )
        artwork = art
    } catch {
      artwork = ''
    }
    return {
      id,
      title: (params.get('t') || 'Shared song').slice(0, 200),
      artist: (params.get('a') || 'VIBEIFY').slice(0, 200),
      duration: Math.max(0, Math.min(3600, Number(params.get('d')) || 0)),
      artwork,
    }
  }, [id, params])
  const liked = useLibrary((s) => (track ? s.isLiked(track) : false))
  // More by this artist so a shared link is not a dead end. Skips the
  // generic placeholder artist (no real catalog query to make).
  const moreQuery =
    track && track.artist !== 'VIBEIFY'
      ? track.artist
      : track && track.title !== 'Shared song'
        ? track.title
        : 'trending hindi songs'
  const more = useTracks(moreQuery, 12)
  const moreTracks = useMemo(
    () => dedupe(more.tracks).filter((t) => !track || (t.id !== track.id && !sameSong(t, track))).slice(0, 8),
    [more.tracks, track],
  )

  useEffect(() => {
    if (!track) return
    document.title = `${track.title} — ${track.artist} | VIBEIFY`
    const setMeta = (sel: string, value: string) =>
      document.querySelector(sel)?.setAttribute('content', value)
    setMeta('meta[property="og:title"]', `${track.title} — ${track.artist} on VIBEIFY`)
    setMeta('meta[name="twitter:title"]', `${track.title} — ${track.artist} on VIBEIFY`)
    setMeta('meta[name="description"]', `Listen to ${track.title} by ${track.artist} on VIBEIFY — free streaming in HD.`)
    if (track.artwork) {
      setMeta('meta[property="og:image"]', track.artwork)
      setMeta('meta[name="twitter:image"]', track.artwork)
    }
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
          <p className="mt-3 max-w-md text-[15px] leading-relaxed text-fog">
            This link looks broken or the song is no longer available.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link to="/" className="btn-cobalt inline-flex min-h-[48px] items-center rounded-full px-6 text-sm font-bold">
              Go home
            </Link>
            <Link to="/search" className="btn-glass inline-flex min-h-[48px] items-center rounded-full px-6 text-sm font-bold text-cream">
              Search songs
            </Link>
            <Link to="/explore" className="btn-glass inline-flex min-h-[48px] items-center rounded-full px-6 text-sm font-bold text-cream">
              Explore music
            </Link>
          </div>
        </div>
      </PageShell>
    )
  }

  const isCurrent = currentId === track.id
  const playing = isCurrent && playerPlaying

  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: cleanTitle(track.title) }]} />
      <div className="relative overflow-hidden px-5 pb-10 pt-6 md:px-8">
        {track.artwork && (
          <img
            src={hiResArtwork(track.artwork, 250)}
            alt=""
            aria-hidden
            loading="lazy" decoding="async" fetchPriority="low" className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-3xl"
          />
        )}
        <div className="relative flex flex-col items-center text-center">
          <p className="eyebrow">Shared with you</p>
          {track.artwork ? (
            <Artwork
              src={track.artwork}
              eager
              className="mt-5 aspect-square w-60 max-w-[78vw] rounded-[28px] object-cover shadow-2xl shadow-black/70 sm:mt-6 sm:w-80"
            />
          ) : (
            <div className="mt-6 grid aspect-square w-64 max-w-[80vw] place-items-center rounded-[28px] bg-panel font-display text-7xl text-fog sm:w-80">
              V
            </div>
          )}
          <h1 className="mt-6 max-w-2xl break-words font-display text-[30px] font-semibold leading-[1.08] text-cream sm:mt-7 sm:text-[46px]">
            {cleanTitle(track.title)}
          </h1>
          <p className="mt-2 text-[15px] text-fog">
            {track.artist !== 'VIBEIFY' ? (
              <Link
                to={`/artist/${encodeURIComponent(track.artist)}`}
                className="-my-2 inline-flex min-h-[44px] items-center font-semibold text-silver transition hover:text-[#8fb0e8]"
              >
                {displayArtist(track.artist)}
              </Link>
            ) : (
              track.artist
            )}
            {track.duration > 0 && ` · ${fmtTime(track.duration)}`}
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              className="btn-primary flex min-h-[54px] items-center gap-2.5 rounded-full px-8 text-sm font-bold"
              onClick={() =>
                playing || isCurrent ? toggle() : void playTrack(track, [track])
              }
            >
              {playing ? <Pause size={19} className="fill-current" /> : <Play size={19} className="fill-current" />}
              {playing ? 'Pause' : 'Play song'}
            </button>
            <button
              className={`icon-btn h-[54px] w-[54px] border border-line bg-panel ${liked ? 'text-cobalt-bright' : ''}`}
              aria-label={liked ? 'Unlike' : 'Like'}
              title={liked ? 'Unlike' : 'Like'}
              onClick={() => toast(toggleLike(track) ? 'Added to Liked Songs' : 'Removed from Liked Songs')}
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
          <TrackShareRow track={track} />
          {!playing && (
            <p className="mt-4 text-[13px] text-fog">Tap Play — the song is ready in your player.</p>
          )}
        </div>
      </div>

      {(more.loading || more.error || moreTracks.length > 0) && (
        <Section
          eyebrow="Keep listening"
          title={track.artist !== 'VIBEIFY' ? `More by ${track.artist}` : 'More to Explore'}
        >
          <div className="px-2 md:px-5">
            {more.loading ? (
              <TrackRowSkeletons count={5} />
            ) : more.error ? (
              <ErrorState message={more.error} onRetry={more.retry} />
            ) : (
              moreTracks.map((t, i) => (
                <TrackRow key={t.id} track={t} queue={moreTracks} index={i} />
              ))
            )}
          </div>
        </Section>
      )}
    </PageShell>
  )
}
