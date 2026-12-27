import { useMemo } from 'react'
import { MoodCard } from '../components/cards/CollectionCards'
import { TrackCard } from '../components/cards/TrackCard'
import { CardSkeletons, EmptyState, ErrorState, PageShell, RowScroller, Section } from '../components/common/ui'
import { useTracks } from '../hooks/useTracks'
import { COLLECTIONS } from '../services/api/saavn'
import { dedupe, preferFullLength } from '../utils/format'

const MOODS = ['happy', 'sad', 'romantic', 'energetic', 'relaxed', 'focus', 'late-night', 'nostalgic']

export default function Vibe() {
  const raw = useTracks(COLLECTIONS.trending.query)
  const tracks = useMemo(() => dedupe(preferFullLength(raw.tracks)), [raw.tracks])
  return (
    <PageShell>
      <div className="px-5 pt-2 md:px-8">
        <p className="eyebrow">Discover Your Vibe</p>
        <h1 className="mt-3 max-w-2xl font-display text-[36px] font-semibold leading-[1.05] sm:text-[40px] text-cream md:text-[60px]">
          How does today <em className="text-cobalt-bright">feel?</em>
        </h1>
        <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-fog">
          Pick a mood. VIBEIFY pulls real tracks for that feeling from the
          catalog — no fake recommendations, just music that matches.
        </p>
      </div>
      <div className="mt-10 grid grid-cols-2 gap-3 px-5 md:grid-cols-4 md:px-8">
        {MOODS.map((slug) => (
          <MoodCard
            key={slug}
            slug={slug}
            title={COLLECTIONS[slug].title}
            blurb={COLLECTIONS[slug].blurb}
          />
        ))}
      </div>
      <Section eyebrow="While you decide" title="Trending Now" to="/collection/trending">
        {raw.loading ? (
          <CardSkeletons />
        ) : raw.error ? (
          <ErrorState message={raw.error} onRetry={raw.retry} />
        ) : !tracks.length ? (
          <EmptyState title="No trending songs right now" hint="Pick a mood above, or try again in a moment." actionLabel="Try again" onAction={raw.retry} />
        ) : (
          <RowScroller>
            {tracks.slice(0, 14).map((t) => (
              <TrackCard key={t.id} track={t} queue={tracks.slice(0, 14)} />
            ))}
          </RowScroller>
        )}
      </Section>
    </PageShell>
  )
}
