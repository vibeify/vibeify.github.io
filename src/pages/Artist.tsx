import { Check, Play, Plus, Radio, Shuffle } from 'lucide-react'
import { useParams } from 'react-router-dom'
import { AlbumCard } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { Breadcrumbs, EmptyState, ErrorState, PageShell, RowScroller, Section, TrackRowSkeletons } from '../components/common/ui'
import { useArtistImage } from '../hooks/useArtistImage'
import { useTracks } from '../hooks/useTracks'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { deriveAlbums } from '../utils/format'

export default function ArtistPage() {
  const { name = '' } = useParams()
  // useParams already URL-decodes; decoding again throws on literal % in names.
  const decoded = name.trim()
  const { tracks: rawTracks, loading, error, retry } = useTracks(decoded, 18)
  // Stamp the page artist as primary so credit lines (rows + player)
  // show them first instead of truncating them behind composers etc.
  const tracks = rawTracks.map((t) => {
    const credit = t.artist
      .split(',')
      .map((x) => x.trim())
      .find((x) => x.toLowerCase() === decoded.toLowerCase())
    return credit ? { ...t, primaryArtist: credit } : t
  })
  const playQueue = usePlayer((s) => s.playQueue)
  const startArtistRadio = usePlayer((s) => s.startArtistRadio)
  const library = useLibrary()
  const toast = useUi((s) => s.toast)
  const following = library.followedArtists.includes(decoded)
  const albums = deriveAlbums(tracks)
  // Real artist photo for the header — never a song poster.
  const artistImage = useArtistImage(decoded)

  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Artists', to: '/explore' }, { label: decoded }]} />
      <div className="relative mx-5 mt-4 overflow-hidden rounded-[28px] border player-dark border-line bg-[linear-gradient(150deg,#26355c,#20211f_65%)] md:mx-8">
        {artistImage.status === 'ready' && (
          <img
            src={artistImage.src}
            alt=""
            aria-hidden="true"
            decoding="async" fetchPriority="low" className="absolute inset-0 h-full w-full scale-110 object-cover object-top opacity-35 blur-md"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/55 to-transparent" />
        <div className="relative px-5 pb-6 pt-6 sm:px-6 sm:pb-8 sm:pt-8 md:px-10 md:pt-14">
          <div className="flex items-end gap-4 sm:gap-5 md:gap-7">
            <ArtistAvatar
              name={decoded}
              eager
              className="h-20 w-20 flex-none shadow-2xl shadow-black/60 ring-4 ring-ink/40 sm:h-28 sm:w-28 md:h-44 md:w-44"
            />
            <div className="min-w-0 flex-1 pb-1">
              <p className="eyebrow">Artist</p>
              <h1 className="mt-2 break-words font-display text-[30px] font-semibold leading-[1.02] text-cream sm:text-[40px] md:text-[68px]">
                {decoded || 'Artist'}
              </h1>
              {!loading && !error && tracks.length > 0 && (
                <p className="mt-2 text-[13px] font-medium text-silver">
                  {tracks.length} popular {tracks.length === 1 ? 'track' : 'tracks'}
                  {albums.length > 0 && ` · ${albums.length} ${albums.length === 1 ? 'album' : 'albums'}`}
                </p>
              )}
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2.5 sm:mt-6 sm:flex sm:flex-wrap sm:gap-3">
            <button
              className="btn-primary flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() => void playQueue(tracks)}
            >
              <Play size={18} className="fill-current" /> Play popular
            </button>
            <button
              className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm text-cream transition hover:bg-ink/70 disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() => void playQueue(tracks, Math.floor(Math.random() * tracks.length), true)}
            >
              <Shuffle size={17} /> Shuffle
            </button>
            <button
              className={`flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm transition ${
                following ? 'bg-cobalt text-cream' : 'border border-cream/25 bg-ink/40 text-cream hover:bg-ink/70'
              }`}
              aria-pressed={following}
              disabled={!decoded}
              onClick={() =>
                toast(library.toggleFollow(decoded) ? `Following ${decoded}` : `Unfollowed ${decoded}`)
              }
            >
              {following ? <Check size={17} /> : <Plus size={17} />}
              {following ? 'Following' : 'Follow'}
            </button>
            <button
              className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm text-cream transition hover:bg-ink/70 disabled:opacity-50"
              disabled={!decoded}
              onClick={() => void startArtistRadio(decoded)}
            >
              <Radio size={17} /> Start radio
            </button>
          </div>
        </div>
      </div>

      <Section eyebrow="Essential" title="Popular Tracks">
        <div className="px-2 md:px-5">
          {loading ? (
            <TrackRowSkeletons count={6} />
          ) : error ? (
            <ErrorState message={error} onRetry={retry} />
          ) : !tracks.length ? (
            <EmptyState
              title={decoded ? 'Artist not found' : 'No artist selected'}
              hint="The catalog returned no tracks for this artist."
              actionLabel="Explore music"
              actionTo="/explore"
            />
          ) : (
            tracks.slice(0, 12).map((t, i) => (
              <TrackRow key={t.id} track={t} queue={tracks} index={i} />
            ))
          )}
        </div>
      </Section>

      {albums.length > 0 && (
        <Section eyebrow="Discography" title="Albums & Singles">
          <RowScroller>
            {albums.map((a) => (
              <AlbumCard key={a.key} album={a} />
            ))}
          </RowScroller>
        </Section>
      )}
    </PageShell>
  )
}
