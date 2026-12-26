import { memo, useMemo } from 'react'
import { AudioLines, Clapperboard, Dumbbell, Flame, Globe, Guitar, Heart, Leaf, ListMusic, Mic2, Music2, PartyPopper, Pause, Piano, Play, Sparkles, Zap, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Album, Artist, Track } from '../../types'
import { usePlayer } from '../../store/player'
import { ArtistAvatar } from '../common/ArtistAvatar'
import { Artwork } from '../common/Artwork'
import { cleanTitle, displayArtist } from '../../utils/format'
import { prefetchAlbum, prefetchArtist } from '../../utils/prefetch'
import { cvCard, sameTrackList } from './renderHelpers'

export const AlbumCard = memo(function AlbumCard({ album }: { album: Album }) {
  // One boolean selector with an O(1) id-set lookup. Previously every
  // album card also subscribed to currentId (re-rendering all of them
  // on every track change) and scanned album.tracks on every player
  // store update, including the ~1s progress tick.
  const trackIds = useMemo(() => new Set(album.tracks.map((t) => t.id)), [album.tracks])
  const playingThis = usePlayer(
    (st) => st.playing && !!st.current && trackIds.has(st.current.id),
  )
  return (
    <article style={cvCard} className="group w-[148px] flex-none snap-start sm:w-[160px] md:w-[190px]">
      <div className="card-art relative aspect-square overflow-hidden rounded-2xl bg-panel">
        <Link
          to={`/album/${encodeURIComponent(album.title)}`}
          aria-label={`Open album ${album.title} by ${album.artist}`}
          onMouseEnter={() => prefetchAlbum(album.title)}
          onFocus={() => prefetchAlbum(album.title)}
        >
          {album.artwork ? (
            <Artwork src={album.artwork} sizes="(max-width: 639px) 148px, (max-width: 767px) 160px, 190px" className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.06]" />
          ) : (
            <div aria-hidden="true" className="grid h-full place-items-center font-display text-4xl text-fog">V</div>
          )}
        </Link>
        <button
          aria-label={`${playingThis ? 'Pause' : 'Play'} album ${album.title}`}
          disabled={!album.tracks.length}
          onClick={() => {
            const cur = usePlayer.getState().current
            return playingThis || (cur && trackIds.has(cur.id))
              ? void usePlayer.getState().toggle()
              : void usePlayer.getState().playQueue(album.tracks)
          }}
          className="play-fab absolute bottom-3 right-3 grid h-12 w-12 translate-y-2 place-items-center rounded-full bg-cream text-ink opacity-0 shadow-xl shadow-black/60 disabled:hidden"
        >
          {playingThis ? <Pause size={20} className="fill-current" /> : <Play size={20} className="ml-0.5 fill-current" />}
        </button>
      </div>
      <Link to={`/album/${encodeURIComponent(album.title)}`} className="mt-2 block truncate py-1 text-[14px] font-semibold text-cream">
        {cleanTitle(album.title)}
      </Link>
      <p className="truncate text-[13px] text-fog">{displayArtist(album.artist)}</p>
    </article>
  )
}, (a, b) =>
  a.album.key === b.album.key && a.album.title === b.album.title &&
  a.album.artist === b.album.artist && a.album.artwork === b.album.artwork &&
  sameTrackList(a.album.tracks, b.album.tracks))

export const ArtistCard = memo(function ArtistCard({ artist }: { artist: Artist }) {
  return (
    <Link to={`/artist/${encodeURIComponent(artist.name)}`} aria-label={`Open artist ${artist.name}`} onMouseEnter={() => prefetchArtist(artist.name)} onFocus={() => prefetchArtist(artist.name)} style={cvCard} className="group w-[128px] flex-none snap-start text-center sm:w-[140px] md:w-[160px]">
      <ArtistAvatar
        name={artist.name}
        sizes="(max-width: 639px) 128px, (max-width: 767px) 140px, 160px"
        className="card-art mx-auto aspect-square w-full"
        imgClassName="transition duration-700 group-hover:scale-[1.07]"
      />
      <p className="mt-3 truncate text-[14px] font-semibold text-cream">{cleanTitle(artist.name)}</p>
      <p className="text-[12px] uppercase tracking-[0.18em] text-fog">Artist</p>
    </Link>
  )
}, (a, b) => a.artist.name === b.artist.name)

/**
 * Distinct two-stop gradient + icon per collection, so Popular
 * Playlists / Language & Genre cards read as rich, tappable artwork
 * (like the album cards below them) instead of flat dark-grey tiles
 * with a faint watermark. Every slug Home/Explore renders is listed;
 * the fallback is still a coloured gradient, never plain grey.
 */
const MOOD_THEMES: Record<string, { from: string; to: string; icon: LucideIcon }> = {
  trending: { from: '#c2410c', to: '#431407', icon: Flame },
  'new-releases': { from: '#0e7490', to: '#083344', icon: Sparkles },
  romantic: { from: '#be123c', to: '#4c0519', icon: Heart },
  sad: { from: '#3b5bdb', to: '#172554', icon: Music2 },
  party: { from: '#b45309', to: '#451a03', icon: PartyPopper },
  workout: { from: '#b91c1c', to: '#450a0a', icon: Dumbbell },
  chill: { from: '#047857', to: '#022c22', icon: Leaf },
  indie: { from: '#7c3aed', to: '#2e1065', icon: Guitar },
  bollywood: { from: '#a21caf', to: '#4a044e', icon: Clapperboard },
  bhojpuri: { from: '#a16207', to: '#422006', icon: Mic2 },
  punjabi: { from: '#15803d', to: '#052e16', icon: Zap },
  english: { from: '#2563eb', to: '#172554', icon: Globe },
  instrumental: { from: '#5b5bd6', to: '#1e1b4b', icon: Piano },
  happy: { from: '#65a30d', to: '#1a2e05', icon: Sparkles },
  energetic: { from: '#db2777', to: '#500724', icon: Zap },
  relaxed: { from: '#0f766e', to: '#042f2e', icon: Leaf },
  focus: { from: '#0369a1', to: '#082f49', icon: AudioLines },
  'late-night': { from: '#6d28d9', to: '#2e1065', icon: Music2 },
  nostalgic: { from: '#92400e', to: '#3b1d02', icon: Music2 },
}

export const MoodCard = memo(function MoodCard({ slug, title, blurb }: { slug: string; title: string; blurb: string }) {
  const theme = MOOD_THEMES[slug] || { from: '#3454a1', to: '#16213d', icon: Music2 }
  const Icon = theme.icon
  return (
    <Link
      to={`/collection/${slug}`}
      className="group relative h-[118px] overflow-hidden rounded-2xl border border-cream/20 p-4 transition sm:h-[132px] sm:p-5 hover:-translate-y-1 hover:border-cream/25 hover:shadow-2xl hover:shadow-black/60"
      style={{ background: `radial-gradient(420px 200px at 88% -20%, rgba(255,255,255,0.28), transparent 62%), linear-gradient(140deg, ${theme.from}, ${theme.to} 86%)` }}
    >
      <span aria-hidden="true" className="absolute -bottom-10 -left-6 h-28 w-28 rounded-full bg-cream/10 blur-2xl transition group-hover:bg-cream/[0.16]" />
      <span aria-hidden="true" className="relative mb-2 grid h-8 w-8 place-items-center rounded-xl bg-cream/15 text-[#f2f0e9] ring-1 ring-cream/20 sm:mb-2.5 sm:h-9 sm:w-9">
        <Icon size={17} />
      </span>
      <span className="relative block font-display text-[21px] font-semibold leading-tight text-[#f2f0e9] sm:text-[24px]">{title}</span>
      <span className="relative mt-1 line-clamp-1 block text-[12px] leading-snug text-[#d8d5cc] sm:text-[13px]">{blurb}</span>
      <span aria-hidden="true" className="play-fab absolute bottom-4 right-4 grid h-10 w-10 place-items-center rounded-full bg-[#f2f0e9] text-[#171817] opacity-0 transition group-hover:opacity-100">
        <Play size={16} className="ml-0.5 fill-current" />
      </span>
    </Link>
  )
})

/**
 * Adaptive playlist mosaic: 1 cover fills the square, 2 sit side by side,
 * 3 = one tall + two stacked, 4 = 2x2 grid. Never a half-width strip.
 */
export const PlaylistCover = memo(function PlaylistCover({
  tracks, className = '', iconSize = 40,
}: {
  tracks: Track[]
  className?: string
  iconSize?: number
}) {
  // Early exit after 4 unique covers: a 500-track playlist previously
  // mapped + Set-deduped every track on every parent render.
  const covers = useMemo(() => {
    const out: string[] = []
    for (const t of tracks) {
      if (t.artwork && !out.includes(t.artwork)) {
        out.push(t.artwork)
        if (out.length >= 4) break
      }
    }
    return out
  }, [tracks])
  const layout =
    covers.length <= 1
      ? 'grid-cols-1 grid-rows-1'
      : covers.length === 2
        ? 'grid-cols-2 grid-rows-1'
        : 'grid-cols-2 grid-rows-2'
  return (
    <div className={`grid aspect-square overflow-hidden bg-panel ${layout} ${className}`}>
      {covers.length ? (
        covers.map((c, i) => (
          <Artwork
            key={c}
            src={c}
            sizes={covers.length > 1 ? '(max-width: 640px) 21vw, 112px' : '(max-width: 640px) 42vw, 224px'}
            className={`h-full min-h-0 w-full min-w-0 ${
              covers.length === 3 && i === 0 ? 'row-span-2' : ''
            }`}
          />
        ))
      ) : (
        <span className="grid place-items-center text-fog">
          <ListMusic size={iconSize} />
        </span>
      )}
    </div>
  )
}, (a, b) => {
  // Visual only: unchanged when the first 4 unique covers are unchanged
  // (early-exit scan, not a 500-track comparison).
  if (a.className !== b.className || a.iconSize !== b.iconSize) return false
  if (a.tracks === b.tracks) return true
  const coversOf = (tracks: Track[]) => {
    const out: string[] = []
    for (const t of tracks) {
      if (t.artwork && !out.includes(t.artwork)) {
        out.push(t.artwork)
        if (out.length >= 4) break
      }
    }
    return out
  }
  const ca = coversOf(a.tracks)
  const cb = coversOf(b.tracks)
  return ca.length === cb.length && ca.every((c, i) => c === cb[i])
})
