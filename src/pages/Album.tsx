import { Check, Play, Plus, Shuffle } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AlbumCard } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { Artwork } from '../components/common/Artwork'
import { Breadcrumbs, EmptyState, ErrorState, InfiniteSentinel, PageShell, RowScroller, Section, TrackRowSkeletons } from '../components/common/ui'
import { useInfiniteReveal } from '../hooks/useInfiniteScroll'
import { useTracks } from '../hooks/useTracks'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { albumTitleOf, cleanTitle, dedupe, deriveAlbums, displayArtist, fmtTime } from '../utils/format'

export default function AlbumPage() {
  const { title = '' } = useParams()
  // useParams already URL-decodes; decoding again throws on literal % in names.
  const decoded = title.trim()
  const { tracks, loading, error, retry } = useTracks(decoded, 18)
  const playQueue = usePlayer((s) => s.playQueue)
  const savedAlbums = useLibrary((s) => s.savedAlbums)
  const toggleAlbum = useLibrary((s) => s.toggleAlbum)
  const toast = useUi((s) => s.toast)

  const albums = useMemo(() => deriveAlbums(tracks), [tracks])
  const album =
    albums.find((a) => a.title.toLowerCase() === decoded.toLowerCase()) || albums[0]
  const list = useMemo(() => {
    const albumTracks = album
      ? tracks.filter((t) => albumTitleOf(t).toLowerCase() === album.title.toLowerCase())
      : []
    return dedupe(albumTracks.length ? albumTracks : tracks)
  }, [tracks, album])
  const total = useMemo(
    () => list.reduce((sum, t) => sum + (t.duration || 0), 0),
    [list],
  )
  const saved = album ? savedAlbums.some((a) => a.key === album.key) : false
  const moreAlbums = useMemo(
    () => albums.filter((a) => a.key !== album?.key).slice(0, 12),
    [albums, album],
  )
  const reveal = useInfiniteReveal({
    total: list.length,
    pageSize: 30,
    resetKey: decoded,
  })

  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Explore', to: '/explore' }, { label: cleanTitle(decoded) }]} />
      <div className="flex flex-col gap-5 px-5 pt-4 sm:flex-row sm:items-end sm:gap-6 md:px-8">
        <div className="mx-auto aspect-square w-40 flex-none overflow-hidden rounded-[24px] bg-panel shadow-2xl shadow-black/60 sm:mx-0 sm:w-52 md:w-64">
          {album?.artwork ? (
            <Artwork src={album.artwork} eager className="h-full w-full object-cover" />
          ) : loading ? (
            <div className="skeleton h-full" role="status" aria-label="Loading album" />
          ) : (
            <div aria-hidden="true" className="grid h-full place-items-center font-display text-6xl text-fog">V</div>
          )}
        </div>
        <div className="min-w-0">
          <p className="eyebrow">Album</p>
          <h1 className="mt-2 break-words font-display text-[34px] font-semibold sm:text-[40px] leading-[1.05] text-cream md:text-[60px]">
            {cleanTitle(album?.title || decoded)}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] text-silver">
            {album?.artist && (
              <Link
                to={`/artist/${encodeURIComponent(album.artist)}`}
                className="-my-2 flex min-h-[44px] items-center gap-2 font-semibold text-cream transition hover:text-[#8fb0e8]"
              >
                <ArtistAvatar name={album.artist} className="h-7 w-7" />
                {displayArtist(album.artist)}
              </Link>
            )}
            {list.length > 0 && (
              <span className="text-fog">
                · {list.length} {list.length === 1 ? 'track' : 'tracks'} · {fmtTime(total)}
              </span>
            )}
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:gap-3">
            <button
              className="btn-primary flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm disabled:opacity-50"
              disabled={!list.length}
              onClick={() => void playQueue(list)}
            >
              <Play size={18} className="fill-current" /> Play album
            </button>
            <button
              className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm text-cream transition hover:border-cobalt-bright disabled:opacity-50"
              disabled={!list.length}
              onClick={() => void playQueue(list, Math.floor(Math.random() * list.length), true)}
            >
              <Shuffle size={17} /> Shuffle
            </button>
            {album && (
              <button
                className={`col-span-2 flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold transition sm:col-span-1 sm:gap-2.5 sm:px-7 sm:text-sm ${
                  saved ? 'bg-cobalt text-cream' : 'border border-line bg-panel text-cream hover:border-cobalt-bright'
                }`}
                onClick={() =>
                  toast(
                    toggleAlbum({ ...album, tracks: list })
                      ? 'Saved to your library'
                      : 'Removed from your library',
                  )
                }
                aria-pressed={saved}
              >
                {saved ? <Check size={17} /> : <Plus size={17} />}
                {saved ? 'Saved' : 'Add to library'}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="mt-8 px-2 md:px-5">
        {loading ? (
          <TrackRowSkeletons count={6} />
        ) : error ? (
          <ErrorState message={error} onRetry={retry} />
        ) : !list.length ? (
          <EmptyState title="Album not found" hint="The catalog returned no tracks for this album." actionLabel="Explore music" actionTo="/explore" />
        ) : (
          <>
            {list.slice(0, reveal.visibleCount).map((t, i) => (
              <TrackRow key={t.id} track={t} queue={list} index={i} />
            ))}
            {list.length > 30 && (
              <InfiniteSentinel
                sentinelRef={reveal.sentinelRef}
                exhausted={reveal.exhausted}
                total={list.length}
              />
            )}
          </>
        )}
      </div>

      {!loading && !error && moreAlbums.length > 0 && (
        <Section eyebrow="Keep listening" title="More Albums Like This">
          <RowScroller>
            {moreAlbums.map((a) => (
              <AlbumCard key={a.key} album={a} />
            ))}
          </RowScroller>
        </Section>
      )}
    </PageShell>
  )
}
