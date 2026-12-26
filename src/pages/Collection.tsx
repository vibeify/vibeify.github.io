import { Play, Shuffle } from 'lucide-react'
import { useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { PlaylistCover } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { Breadcrumbs, EmptyState, ErrorState, InfiniteSentinel, PageShell, TrackRowSkeletons } from '../components/common/ui'
import { relatedQueries, useInfiniteReveal, useMoreTracks } from '../hooks/useInfiniteScroll'
import { useTracks } from '../hooks/useTracks'
import { COLLECTIONS } from '../services/api/saavn'
import { usePlayer } from '../store/player'
import { sortByFreshness, uniqueArtworkTracks } from '../utils/format'

export default function Collection() {
  const { slug = 'trending' } = useParams()
  const meta = COLLECTIONS[slug]
  const { tracks: baseTracks, loading, error, retry } = useTracks(meta?.query ?? '', 18)
  const playQueue = usePlayer((s) => s.playQueue)
  // Infinite scroll: reveal progressively, then fetch related rounds
  // (de-duplicated, capped) as the sentinel approaches.
  const moreQueries = useMemo(
    () => (meta ? relatedQueries(meta.query) : []),
    [meta],
  )
  const more = useMoreTracks({
    base: baseTracks,
    queries: moreQueries,
    resetKey: slug,
    enabled: !loading && !error && baseTracks.length > 0,
  })
  const tracks = useMemo(
    () =>
      slug === 'new-releases'
        ? uniqueArtworkTracks(sortByFreshness(more.tracks))
        : more.tracks,
    [more.tracks, slug],
  )
  const reveal = useInfiniteReveal({
    total: tracks.length,
    pageSize: 18,
    resetKey: slug,
    canLoadMore: more.canLoadMore,
    onLoadMore: more.loadMore,
  })

  if (!meta) {
    return (
      <PageShell>
        <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Explore', to: '/explore' }, { label: 'Not found' }]} />
        <EmptyState
          title="Collection not found"
          hint="This collection does not exist."
          actionLabel="Browse Explore"
          actionTo="/explore"
        />
      </PageShell>
    )
  }

  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Explore', to: '/explore' }, { label: meta.title }]} />
      <div className="flex flex-col gap-5 px-5 pt-4 sm:flex-row sm:items-end sm:gap-6 md:px-8">
        {loading && !tracks.length ? (
          <div className="skeleton mx-auto aspect-square w-40 flex-none rounded-[24px] sm:mx-0 sm:w-44 md:w-56" role="status" aria-label="Loading collection" />
        ) : (
          <PlaylistCover tracks={tracks} iconSize={56} className="mx-auto w-40 flex-none rounded-[24px] shadow-2xl shadow-black/60 sm:mx-0 sm:w-44 md:w-56" />
        )}
        <div className="min-w-0">
          <p className="eyebrow">Collection</p>
          <h1 className="mt-2 break-words font-display text-[34px] font-semibold sm:text-[42px] leading-none text-cream md:text-[64px]">
            {meta.title}
          </h1>
          <p className="mt-3 text-[15px] text-fog">{meta.blurb}</p>
          <p className="mt-1 text-[13px] text-fog" role="status">
            {loading ? 'Loading songs…' : error ? 'Could not load songs' : `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'} · HD`}
          </p>
          <div className="mt-5 flex gap-2.5 sm:flex-wrap sm:gap-3">
            <button
              className="btn-primary flex min-h-[50px] flex-1 items-center justify-center sm:flex-none gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() => void playQueue(tracks)}
            >
              <Play size={18} className="fill-current" /> Play
            </button>
            <button
              className="btn-glass flex min-h-[50px] flex-1 items-center justify-center sm:flex-none gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm text-cream transition hover:border-cobalt-bright disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() =>
                void playQueue(tracks, Math.floor(Math.random() * tracks.length), true)
              }
            >
              <Shuffle size={17} /> Shuffle
            </button>
          </div>
        </div>
      </div>

      <div className="mt-8 px-2 md:px-5">
        {loading ? (
          <TrackRowSkeletons count={8} />
        ) : error ? (
          <ErrorState message={error} onRetry={retry} />
        ) : !tracks.length ? (
          <EmptyState title="Nothing here yet" hint="Try another collection." actionLabel="Browse Explore" actionTo="/explore" />
        ) : (
          <>
            {tracks.slice(0, reveal.visibleCount).map((t, i) => (
              <TrackRow key={t.id} track={t} queue={tracks} index={i} />
            ))}
            <InfiniteSentinel
              sentinelRef={reveal.sentinelRef}
              loadingMore={more.loadingMore}
              exhausted={reveal.exhausted}
              total={tracks.length}
            />
          </>
        )}
      </div>
    </PageShell>
  )
}
