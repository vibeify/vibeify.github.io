import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { AlbumCard, ArtistCard, MoodCard } from '../components/cards/CollectionCards'
import { TrackCard } from '../components/cards/TrackCard'
import { CardSkeletons, EmptyState, ErrorState, InfiniteSentinel, PageShell, RowScroller, Section } from '../components/common/ui'
import { useInfiniteReveal, useMoreTracks } from '../hooks/useInfiniteScroll'
import { useTracks } from '../hooks/useTracks'
import { COLLECTIONS } from '../services/api/saavn'
import { artworkKey, dedupe, deriveAlbums, deriveArtists, preferFullLength, sortByFreshness, uniqueArtworkTracks, withoutSongs } from '../utils/format'

const GENRES = [
  'romantic', 'sad', 'party', 'workout', 'chill', 'indie',
  'bollywood', 'bhojpuri', 'punjabi', 'english', 'instrumental',
]

const FEED_QUERIES = [
  'bollywood hits', 'punjabi hits', 'romantic hindi songs',
  'party hits hindi', 'sad hindi songs', 'english pop hits',
]
const EMPTY: never[] = []

export default function Explore() {
  const trendingRaw = useTracks(COLLECTIONS.trending.query)
  const freshRaw = useTracks(COLLECTIONS['new-releases'].query)
  // All derivations memoized: dedupe/withoutSongs are O(n^2) sameSong
  // and previously reran (with fresh array identities defeating every
  // card memo) on each render, including every feed reveal.
  const trendingTracks = useMemo(
    () => uniqueArtworkTracks(dedupe(preferFullLength(trendingRaw.tracks))).slice(0, 14),
    [trendingRaw.tracks],
  )
  const trending = { ...trendingRaw, tracks: trendingTracks }
  // Cross-row dedupe: New Music never repeats a Trending song, and
  // Keep Exploring never repeats either row above it.
  const freshTracks = useMemo(
    () => {
      // Freshness first (known recent releases lead, known-old trail),
      // then one cover per card across Trending + New Music.
      const claimed = new Set(trendingTracks.map((t) => artworkKey(t.artwork)).filter(Boolean))
      return uniqueArtworkTracks(
        sortByFreshness(withoutSongs(preferFullLength(freshRaw.tracks), trendingTracks)),
        claimed,
      ).slice(0, 14)
    },
    [freshRaw.tracks, trendingTracks],
  )
  const fresh = { ...freshRaw, tracks: freshTracks }
  // Derived from tracks already fetched — no extra API calls.
  const artists = useMemo(
    () => deriveArtists([...trendingTracks, ...freshTracks]).slice(0, 12),
    [trendingTracks, freshTracks],
  )
  // Album cards never repeat a poster already shown in the song rows
  // above (swap to another of the album's covers, else skip the album).
  const albums = useMemo(() => {
    const shownArtwork = new Set(
      [...trendingTracks, ...freshTracks].map((t) => artworkKey(t.artwork)).filter(Boolean),
    )
    return deriveAlbums([...freshTracks, ...trendingTracks])
      .flatMap((a) => {
        const covers = [...new Set(
          [a.artwork, ...a.tracks.flatMap((t) => [t.albumArtwork, t.artwork])].filter(Boolean) as string[],
        )]
        const cover = covers.find((c) => !shownArtwork.has(artworkKey(c)))
        if (covers.length && !cover) return []
        if (cover) shownArtwork.add(artworkKey(cover))
        return [{ ...a, artwork: cover || '' }]
      })
      .slice(0, 12)
  }, [trendingTracks, freshTracks])
  // Infinite "Keep Exploring" feed: starts from songs already fetched
  // (no extra calls), then pulls further catalog rounds on scroll.
  const shownAbove = useMemo(
    () => dedupe([...trendingTracks, ...freshTracks]),
    [trendingTracks, freshTracks],
  )
  const feed = useMoreTracks({
    base: EMPTY,
    exclude: shownAbove,
    queries: FEED_QUERIES,
    resetKey: 'explore',
    enabled: shownAbove.length > 0,
  })
  const feedReveal = useInfiniteReveal({
    total: feed.tracks.length,
    pageSize: 12,
    resetKey: 'explore',
    canLoadMore: feed.canLoadMore,
    onLoadMore: feed.loadMore,
  })
  return (
    <PageShell>
      <div className="px-5 pt-2 md:px-8">
        <p className="eyebrow">Explore</p>
        <h1 className="mt-3 font-display text-[36px] font-semibold leading-[1.05] sm:text-[40px] text-cream md:text-[56px]">
          Find your next <em className="text-cobalt-bright">obsession.</em>
        </h1>
      </div>

      <Section eyebrow="Charts" title="Trending Now" to="/collection/trending">
        {trending.loading ? (
          <CardSkeletons />
        ) : trending.error ? (
          <ErrorState message={trending.error} onRetry={trending.retry} />
        ) : !trending.tracks.length ? (
          <EmptyState title="No trending songs right now" hint="The catalog returned nothing — try again in a moment." actionLabel="Try again" onAction={trending.retry} />
        ) : (
          <RowScroller>
            {trending.tracks.map((t) => (
              <TrackCard key={t.id} track={t} queue={trending.tracks} />
            ))}
          </RowScroller>
        )}
      </Section>

      <Section eyebrow="Fresh" title="New Music" to="/collection/new-releases">
        {fresh.loading ? (
          <CardSkeletons />
        ) : fresh.error ? (
          <ErrorState message={fresh.error} onRetry={fresh.retry} />
        ) : !fresh.tracks.length ? (
          <EmptyState title="No new music right now" hint="The catalog returned nothing — try again in a moment." actionLabel="Try again" onAction={fresh.retry} />
        ) : (
          <RowScroller>
            {fresh.tracks.map((t) => (
              <TrackCard key={t.id} track={t} queue={fresh.tracks} />
            ))}
          </RowScroller>
        )}
      </Section>

      {(artists.length > 0 || trending.loading || fresh.loading) && (
        <Section eyebrow="Voices" title="Popular Artists">
          {artists.length ? (
            <RowScroller>
              {artists.map((a) => (
                <ArtistCard key={a.name} artist={a} />
              ))}
            </RowScroller>
          ) : (
            <CardSkeletons />
          )}
        </Section>
      )}

      {(albums.length > 0 || trending.loading || fresh.loading) && (
        <Section eyebrow="Collections" title="Albums to Explore">
          {albums.length ? (
            <RowScroller>
              {albums.map((a) => (
                <AlbumCard key={a.key} album={a} />
              ))}
            </RowScroller>
          ) : (
            <CardSkeletons />
          )}
        </Section>
      )}

      <Section eyebrow="Genres & moods" title="Browse Collections">
        <div className="grid grid-cols-2 gap-3 px-5 md:grid-cols-3 md:px-8 xl:grid-cols-4">
          {GENRES.map((slug) => (
            <MoodCard
              key={slug}
              slug={slug}
              title={COLLECTIONS[slug].title}
              blurb={COLLECTIONS[slug].blurb}
            />
          ))}
          <Link
            to="/vibe"
            className="grid h-[118px] place-items-center rounded-2xl bg-cobalt p-4 text-center transition hover:-translate-y-1 focus-visible:-translate-y-1 sm:h-[132px] sm:p-5"
          >
            <span>
              <span className="block font-display text-[21px] font-semibold leading-tight text-cream sm:text-[24px]">
                Discover Your Vibe
              </span>
              <span className="text-[13px] text-cream/80">Music for every mood</span>
            </span>
          </Link>
        </div>
      </Section>

      {feed.tracks.length > 0 && (
        <Section eyebrow="More for you" title="Keep Exploring">
          <div className="grid grid-cols-2 gap-4 px-5 sm:flex sm:flex-wrap md:px-8 [&>*]:w-full sm:[&>*]:w-[160px] md:[&>*]:w-[190px]">
            {uniqueArtworkTracks(feed.tracks.slice(0, feedReveal.visibleCount)).map((t) => (
              <TrackCard key={t.id} track={t} queue={feed.tracks} />
            ))}
          </div>
          <InfiniteSentinel
            sentinelRef={feedReveal.sentinelRef}
            loadingMore={feed.loadingMore}
            exhausted={feedReveal.exhausted}
            total={feed.tracks.length}
          />
        </Section>
      )}
    </PageShell>
  )
}
