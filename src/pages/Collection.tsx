import { Play, Shuffle } from 'lucide-react'
import { useParams } from 'react-router-dom'
import { TrackRow } from '../components/cards/TrackCard'
import { Breadcrumbs, EmptyState, ErrorState, PageShell } from '../components/common/ui'
import { useTracks } from '../hooks/useTracks'
import { COLLECTIONS } from '../services/api/saavn'
import { usePlayer } from '../store/player'

export default function Collection() {
  const { slug = 'trending' } = useParams()
  const meta = COLLECTIONS[slug]
  const { tracks, loading, error, retry } = useTracks(meta?.query ?? '', 18)
  const player = usePlayer()
  const covers = [...new Set(tracks.map((t) => t.artwork).filter(Boolean))].slice(0, 4)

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
      <div className="flex flex-col gap-6 px-5 pt-4 sm:flex-row sm:items-end md:px-8">
        <div className="grid aspect-square w-44 flex-none grid-cols-2 overflow-hidden rounded-[24px] bg-panel shadow-2xl shadow-black/60 md:w-56">
          {covers.length ? (
            covers.map((c) => <img key={c} src={c} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />)
          ) : (
            <div className="skeleton col-span-2 h-full" />
          )}
        </div>
        <div className="min-w-0">
          <p className="eyebrow">Collection</p>
          <h1 className="mt-2 break-words font-display text-[34px] font-semibold sm:text-[42px] leading-none text-cream md:text-[64px]">
            {meta.title}
          </h1>
          <p className="mt-3 text-[15px] text-fog">{meta.blurb}</p>
          <p className="mt-1 text-[13px] text-fog">
            {loading ? 'Loading…' : `${tracks.length} songs · up to 320 kbps`}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              className="btn-primary flex min-h-[50px] items-center gap-2.5 rounded-full px-7 text-sm font-bold disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() => void player.playQueue(tracks)}
            >
              <Play size={18} className="fill-current" /> Play
            </button>
            <button
              className="btn-glass flex min-h-[50px] items-center gap-2.5 rounded-full px-7 text-sm font-bold text-cream transition hover:border-cobalt-bright disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() =>
                void player.playQueue(tracks, Math.floor(Math.random() * tracks.length), true)
              }
            >
              <Shuffle size={17} /> Shuffle
            </button>
          </div>
        </div>
      </div>

      <div className="mt-8 px-2 md:px-5">
        {loading ? (
          <div className="space-y-2 px-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="skeleton h-16 rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={retry} />
        ) : !tracks.length ? (
          <EmptyState title="Nothing here yet" hint="Try another collection." actionLabel="Browse Explore" actionTo="/explore" />
        ) : (
          tracks.map((t, i) => <TrackRow key={t.id} track={t} queue={tracks} index={i} />)
        )}
      </div>
    </PageShell>
  )
}
