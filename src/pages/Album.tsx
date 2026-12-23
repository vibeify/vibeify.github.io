import { Check, Play, Plus, Shuffle } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { TrackRow } from '../components/cards/TrackCard'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { Breadcrumbs, EmptyState, ErrorState, PageShell } from '../components/common/ui'
import { useTracks } from '../hooks/useTracks'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { albumTitleOf, deriveAlbums, fmtTime } from '../utils/format'

export default function AlbumPage() {
  const { title = '' } = useParams()
  // useParams already URL-decodes; decoding again throws on literal % in names.
  const decoded = title.trim()
  const { tracks, loading, error, retry } = useTracks(decoded, 18)
  const player = usePlayer()
  const library = useLibrary()
  const toast = useUi((s) => s.toast)

  const albums = deriveAlbums(tracks)
  const album =
    albums.find((a) => a.title.toLowerCase() === decoded.toLowerCase()) || albums[0]
  const albumTracks = album
    ? tracks.filter((t) => albumTitleOf(t).toLowerCase() === album.title.toLowerCase())
    : []
  const list = albumTracks.length ? albumTracks : tracks
  const total = list.reduce((sum, t) => sum + (t.duration || 0), 0)
  const saved = album ? library.savedAlbums.some((a) => a.key === album.key) : false

  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Explore', to: '/explore' }, { label: decoded }]} />
      <div className="flex flex-col gap-6 px-5 pt-4 sm:flex-row sm:items-end md:px-8">
        <div className="aspect-square w-44 flex-none sm:w-52 overflow-hidden rounded-[24px] bg-panel shadow-2xl shadow-black/60 md:w-64">
          {album?.artwork ? (
            <img src={album.artwork} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
          ) : (
            <div className="skeleton h-full" />
          )}
        </div>
        <div className="min-w-0">
          <p className="eyebrow">Album</p>
          <h1 className="mt-2 break-words font-display text-[34px] font-semibold sm:text-[40px] leading-[1.05] text-cream md:text-[60px]">
            {album?.title || decoded}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] text-silver">
            {album?.artist && (
              <Link
                to={`/artist/${encodeURIComponent(album.artist)}`}
                className="flex items-center gap-2 font-semibold text-cream transition hover:text-cobalt-bright"
              >
                <ArtistAvatar name={album.artist} className="h-7 w-7" />
                {album.artist}
              </Link>
            )}
            {list.length > 0 && (
              <span className="text-fog">
                · {list.length} {list.length === 1 ? 'track' : 'tracks'} · {fmtTime(total)}
              </span>
            )}
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              className="btn-primary flex min-h-[50px] items-center gap-2.5 rounded-full px-7 text-sm font-bold disabled:opacity-50"
              disabled={!list.length}
              onClick={() => void player.playQueue(list)}
            >
              <Play size={18} className="fill-current" /> Play album
            </button>
            <button
              className="btn-glass flex min-h-[50px] items-center gap-2.5 rounded-full px-7 text-sm font-bold text-cream transition hover:border-cobalt-bright disabled:opacity-50"
              disabled={!list.length}
              onClick={() => void player.playQueue(list, Math.floor(Math.random() * list.length), true)}
            >
              <Shuffle size={17} /> Shuffle
            </button>
            {album && (
              <button
                className={`flex min-h-[50px] items-center gap-2.5 rounded-full px-7 text-sm font-bold transition ${
                  saved ? 'bg-cobalt text-cream' : 'border border-line bg-panel text-cream hover:border-cobalt-bright'
                }`}
                onClick={() =>
                  toast(
                    library.toggleAlbum({ ...album, tracks: list })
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
          <div className="space-y-2 px-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton h-16 rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={retry} />
        ) : !list.length ? (
          <EmptyState title="Album not found" hint="The catalog returned no tracks for this album." actionLabel="Explore music" actionTo="/explore" />
        ) : (
          list.map((t, i) => <TrackRow key={t.id} track={t} queue={list} index={i} />)
        )}
      </div>
    </PageShell>
  )
}
