import { Link } from 'react-router-dom'
import { AlbumCard, ArtistCard, MoodCard } from '../components/cards/CollectionCards'
import { TrackCard } from '../components/cards/TrackCard'
import { CardSkeletons, EmptyState, ErrorState, PageShell, RowScroller, Section } from '../components/common/ui'
import { useTracks } from '../hooks/useTracks'
import { COLLECTIONS } from '../services/api/saavn'
import { deriveAlbums, deriveArtists, preferFullLength } from '../utils/format'

const GENRES = [
  'romantic', 'sad', 'party', 'workout', 'chill', 'indie',
  'bollywood', 'bhojpuri', 'punjabi', 'english', 'instrumental',
]

export default function Explore() {
  const trendingRaw = useTracks(COLLECTIONS.trending.query)
  const freshRaw = useTracks(COLLECTIONS['new-releases'].query)
  const trending = { ...trendingRaw, tracks: preferFullLength(trendingRaw.tracks) }
  const fresh = { ...freshRaw, tracks: preferFullLength(freshRaw.tracks) }
  // Derived from tracks already fetched — no extra API calls.
  const artists = deriveArtists([...trending.tracks, ...fresh.tracks]).slice(0, 12)
  const albums = deriveAlbums([...fresh.tracks, ...trending.tracks]).slice(0, 12)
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
            {trending.tracks.slice(0, 14).map((t) => (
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
            {fresh.tracks.slice(0, 14).map((t) => (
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
    </PageShell>
  )
}
