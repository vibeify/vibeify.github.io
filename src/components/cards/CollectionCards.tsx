import { memo } from 'react'
import { ListMusic, Pause, Play } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Album, Artist, Track } from '../../types'
import { usePlayer } from '../../store/player'
import { ArtistAvatar } from '../common/ArtistAvatar'
import { Artwork } from '../common/Artwork'
import { prefetchAlbum, prefetchArtist } from '../../utils/prefetch'

export const AlbumCard = memo(function AlbumCard({ album }: { album: Album }) {
  const currentId = usePlayer((st) => st.current?.id)
  const playingThis = usePlayer((st) => st.playing && album.tracks.some((t) => t.id === st.current?.id))
  return (
    <article className="group w-[148px] flex-none snap-start sm:w-[160px] md:w-[190px]">
      <div className="card-art relative aspect-square overflow-hidden rounded-2xl bg-panel">
        <Link
          to={`/album/${encodeURIComponent(album.title)}`}
          aria-label={`Open album ${album.title} by ${album.artist}`}
          onMouseEnter={() => prefetchAlbum(album.title)}
          onFocus={() => prefetchAlbum(album.title)}
        >
          {album.artwork ? (
            <Artwork src={album.artwork} className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.06]" />
          ) : (
            <div aria-hidden="true" className="grid h-full place-items-center font-display text-4xl text-fog">V</div>
          )}
        </Link>
        <button
          aria-label={`${playingThis ? 'Pause' : 'Play'} album ${album.title}`}
          disabled={!album.tracks.length}
          onClick={() =>
            playingThis || album.tracks.some((t) => t.id === currentId)
              ? void usePlayer.getState().toggle()
              : void usePlayer.getState().playQueue(album.tracks)
          }
          className="play-fab absolute bottom-3 right-3 grid h-12 w-12 translate-y-2 place-items-center rounded-full bg-cream text-ink opacity-0 shadow-xl shadow-black/60 disabled:hidden"
        >
          {playingThis ? <Pause size={20} className="fill-current" /> : <Play size={20} className="ml-0.5 fill-current" />}
        </button>
      </div>
      <Link to={`/album/${encodeURIComponent(album.title)}`} className="mt-2 block truncate py-1 text-[14px] font-semibold text-cream">
        {album.title}
      </Link>
      <p className="truncate text-[13px] text-fog">{album.artist}</p>
    </article>
  )
})

export const ArtistCard = memo(function ArtistCard({ artist }: { artist: Artist }) {
  return (
    <Link to={`/artist/${encodeURIComponent(artist.name)}`} aria-label={`Open artist ${artist.name}`} onMouseEnter={() => prefetchArtist(artist.name)} onFocus={() => prefetchArtist(artist.name)} className="group w-[128px] flex-none snap-start text-center sm:w-[140px] md:w-[160px]">
      <ArtistAvatar
        name={artist.name}
        className="card-art mx-auto aspect-square w-full"
        imgClassName="transition duration-700 group-hover:scale-[1.07]"
      />
      <p className="mt-3 truncate text-[14px] font-semibold text-cream">{artist.name}</p>
      <p className="text-[12px] uppercase tracking-[0.18em] text-fog">Artist</p>
    </Link>
  )
})

const MOOD_TONES: Record<string, string> = {
  happy: '#3d4a2a', sad: '#2c3444', romantic: '#4a2e35', energetic: '#54401f',
  relaxed: '#2a4038', focus: '#2e3a4a', 'late-night': '#26263a', nostalgic: '#4a3a28',
}

export const MoodCard = memo(function MoodCard({ slug, title, blurb }: { slug: string; title: string; blurb: string }) {
  return (
    <Link
      to={`/collection/${slug}`}
      className="group relative h-[118px] overflow-hidden rounded-2xl border border-line p-4 transition sm:h-[132px] sm:p-5 hover:-translate-y-1 hover:shadow-2xl hover:shadow-black/60"
      style={{ background: `linear-gradient(140deg, ${MOOD_TONES[slug] || '#2c3444'}, #20211f 78%)` }}
    >
      <span aria-hidden="true" className="absolute -right-5 -top-8 font-display text-[110px] italic leading-none text-cream/[0.07] transition group-hover:scale-110">
        {title.charAt(0)}
      </span>
      <span className="relative block font-display text-[21px] font-semibold leading-tight text-cream sm:text-[24px]">{title}</span>
      <span className="relative mt-1 line-clamp-2 block text-[12px] leading-snug text-silver sm:text-[13px]">{blurb}</span>
      <span aria-hidden="true" className="play-fab absolute bottom-4 right-4 grid h-10 w-10 place-items-center rounded-full bg-cream text-ink opacity-0 transition group-hover:opacity-100">
        <Play size={16} className="ml-0.5 fill-current" />
      </span>
    </Link>
  )
})

/**
 * Adaptive playlist mosaic: 1 cover fills the square, 2 sit side by side,
 * 3 = one tall + two stacked, 4 = 2x2 grid. Never a half-width strip.
 */
export function PlaylistCover({
  tracks, className = '', iconSize = 40,
}: {
  tracks: Track[]
  className?: string
  iconSize?: number
}) {
  const covers = [...new Set(tracks.map((t) => t.artwork).filter(Boolean))].slice(0, 4)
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
            className={`h-full min-h-0 w-full object-cover ${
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
}
