import { BarChart3, Clock3, Heart, Play, Plus, Trash2, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AlbumCard, PlaylistCover } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { Artwork } from '../components/common/Artwork'
import { EmptyState, PageShell, RowScroller, Section } from '../components/common/ui'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { fmtListening, topArtists, topTracks, useStats } from '../store/stats'
import { useUi } from '../store/ui'

function StatsSection() {
  const stats = useStats()
  const tracks = topTracks(stats, 5)
  const artists = topArtists(stats, 5)
  if (!stats.totalPlays) {
    return (
      <Section eyebrow="Your Sound" title="Listening Stats">
        <EmptyState title="No stats yet" hint="Play some songs — your top artists and tracks will appear here." />
      </Section>
    )
  }
  const maxArtistPlays = Math.max(1, ...artists.map((a) => a.plays))
  return (
    <Section eyebrow="Your Sound" title="Listening Stats">
      <div className="grid gap-4 px-5 md:px-8 lg:grid-cols-3">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
          <div className="rounded-3xl border border-line bg-[linear-gradient(150deg,#26355c,#20211f_70%)] p-4 sm:p-5">
            <BarChart3 size={20} className="text-cobalt-bright" />
            <p className="mt-3 font-display text-[30px] font-semibold leading-none sm:text-[36px] text-cream">
              {stats.totalPlays}
            </p>
            <p className="mt-1.5 text-[12px] font-semibold uppercase tracking-[0.18em] text-fog">
              Songs played
            </p>
          </div>
          <div className="rounded-3xl border border-line bg-panel p-4 sm:p-5">
            <Clock3 size={20} className="text-cobalt-bright" />
            <p className="mt-3 font-display text-[30px] font-semibold leading-none sm:text-[36px] text-cream">
              {fmtListening(stats.totalSeconds)}
            </p>
            <p className="mt-1.5 text-[12px] font-semibold uppercase tracking-[0.18em] text-fog">
              Listening time
            </p>
          </div>
        </div>

        <div className="rounded-3xl border border-line bg-panel p-4 sm:p-5">
          <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.2em] text-fog">
            <Trophy size={14} className="text-cobalt-bright" /> Top Artists
          </p>
          <div className="mt-4 space-y-3.5">
            {artists.map((a, i) => (
              <Link
                key={a.name}
                to={`/artist/${encodeURIComponent(a.name)}`}
                className="group flex items-center gap-3"
              >
                <span className="w-5 flex-none text-center font-display text-[15px] font-semibold text-fog">
                  {i + 1}
                </span>
                <ArtistAvatar name={a.name} className="h-10 w-10 flex-none" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-cream group-hover:text-cobalt-bright">
                    {a.name}
                  </span>
                  <span className="mt-1 block h-1 overflow-hidden rounded-full bg-line">
                    <span
                      className="block h-full rounded-full bg-cobalt-bright transition-all duration-700"
                      style={{ width: `${(a.plays / maxArtistPlays) * 100}%` }}
                    />
                  </span>
                </span>
                <span className="flex-none text-[12px] font-semibold tabular-nums text-fog">
                  {a.plays} {a.plays === 1 ? 'play' : 'plays'}
                </span>
              </Link>
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-line bg-panel p-4 sm:p-5">
          <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.2em] text-fog">
            <Trophy size={14} className="text-cobalt-bright" /> Top Songs
          </p>
          <div className="mt-4 space-y-3.5">
            {tracks.map((t, i) => (
              <div key={t.id} className="flex items-center gap-3">
                <span className="w-5 flex-none text-center font-display text-[15px] font-semibold text-fog">
                  {i + 1}
                </span>
                {t.artwork ? (
                  <Artwork src={t.artwork} className="h-10 w-10 flex-none rounded-lg object-cover" />
                ) : (
                  <span className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-ink font-display text-fog">V</span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-cream">{t.title}</span>
                  <span className="block truncate text-[12px] text-fog">
                    {t.artist} · {fmtListening(t.seconds)}
                  </span>
                </span>
                <span className="flex-none text-[12px] font-semibold tabular-nums text-fog">
                  {t.plays} {t.plays === 1 ? 'play' : 'plays'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  )
}

export default function Library() {
  const library = useLibrary()
  const player = usePlayer()
  const setCreateOpen = useUi((s) => s.setCreatePlaylistOpen)
  const toast = useUi((s) => s.toast)

  return (
    <PageShell>
      <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-2 md:px-8">
        <div>
          <p className="eyebrow">Your Library</p>
          <h1 className="mt-3 font-display text-[36px] font-semibold leading-[1.05] sm:text-[40px] text-cream md:text-[56px]">
            Made by <em className="text-cobalt-bright">you.</em>
          </h1>
        </div>
        <button
          className="btn-cobalt flex min-h-[50px] items-center gap-2.5 rounded-full px-6 text-sm font-bold"
          onClick={() => setCreateOpen(true)}
        >
          <Plus size={17} /> New playlist
        </button>
      </div>

      <StatsSection />

      <Section eyebrow="Playlists" title="My Playlists">
        {library.playlists.length ? (
          <div className="grid grid-cols-2 gap-4 px-5 sm:grid-cols-3 md:px-8 lg:grid-cols-4">
            {library.playlists.map((p) => (
              <Link key={p.id} to={`/playlist/${p.id}`} className="group">
                <PlaylistCover tracks={p.tracks} className="card-art rounded-2xl" />
                <p className="mt-3 truncate text-[14px] font-semibold text-cream">{p.name}</p>
                <p className="text-[13px] text-fog">
                  {p.tracks.length} {p.tracks.length === 1 ? 'song' : 'songs'}
                </p>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState title="No playlists yet" hint="Tap New playlist and start building your sound." />
        )}
      </Section>

      <Section eyebrow="Favorites" title="Liked Songs">
        {library.liked.length ? (
          <>
            <div className="mb-3 px-5 md:px-8">
              <button
                className="btn-primary flex min-h-[48px] items-center gap-2.5 rounded-full px-6 text-sm font-bold"
                onClick={() => void player.playQueue(library.liked)}
              >
                <Play size={17} className="fill-current" /> Play liked
              </button>
            </div>
            <div className="px-2 md:px-5">
              {library.liked.map((t, i) => (
                <TrackRow key={t.id} track={t} queue={library.liked} index={i} />
              ))}
            </div>
          </>
        ) : (
          <EmptyState title="Nothing liked yet" hint="Tap the heart on any song and it will live here." actionLabel="Find songs" actionTo="/search" />
        )}
      </Section>

      {library.savedAlbums.length > 0 && (
        <Section eyebrow="Saved" title="Saved Albums">
          <RowScroller>
            {library.savedAlbums.map((a) => (
              <AlbumCard key={a.key} album={a} />
            ))}
          </RowScroller>
        </Section>
      )}

      {library.followedArtists.length > 0 && (
        <Section eyebrow="Following" title="Followed Artists">
          <div className="flex flex-wrap gap-2 px-5 md:px-8">
            {library.followedArtists.map((name) => (
              <Link
                key={name}
                to={`/artist/${encodeURIComponent(name)}`}
                className="flex min-h-[52px] max-w-full items-center gap-3 rounded-full border border-line bg-panel py-1.5 pl-1.5 pr-5 text-sm font-semibold text-cream transition hover:border-cobalt-bright"
              >
                <ArtistAvatar name={name} className="h-10 w-10 flex-none" />
                <span className="truncate">{name}</span>
              </Link>
            ))}
          </div>
        </Section>
      )}

      <Section eyebrow="History" title="Recently Played">
        {library.recent.length ? (
          <>
            <div className="mb-3 px-5 md:px-8">
              <button
                className="flex min-h-[44px] items-center gap-2 text-[13px] font-semibold text-fog transition hover:text-cream"
                onClick={() => {
                  library.clearRecent()
                  toast('Listening history cleared')
                }}
              >
                <Trash2 size={15} /> Clear listening history
              </button>
            </div>
            <div className="px-2 md:px-5">
              {library.recent.map((t, i) => (
                <TrackRow key={`${t.id}-${i}`} track={t} queue={library.recent} index={i} />
              ))}
            </div>
          </>
        ) : (
          <EmptyState title="No history yet" hint="Songs you play will show up here." actionLabel="Start listening" actionTo="/" />
        )}
      </Section>

      <p className="mt-10 flex items-center gap-2 px-5 text-[13px] text-fog md:px-8">
        <Heart size={14} className="fill-current text-cobalt-bright" />
        Your library is saved on this device and survives refresh.
      </p>
    </PageShell>
  )
}
