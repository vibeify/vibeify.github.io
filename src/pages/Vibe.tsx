import { MoodCard } from '../components/cards/CollectionCards'
import { PageShell } from '../components/common/ui'
import { COLLECTIONS } from '../services/api/saavn'

const MOODS = ['happy', 'sad', 'romantic', 'energetic', 'relaxed', 'focus', 'late-night', 'nostalgic']

export default function Vibe() {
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
    </PageShell>
  )
}
