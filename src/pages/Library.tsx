import { BarChart3, Clock3, Download, Heart, Play, Plus, Shuffle, Trash2, Trophy, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlbumCard, PlaylistCover } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { Artwork } from '../components/common/Artwork'
import { EmptyState, PageShell, RowScroller, Section } from '../components/common/ui'
import { ConfirmModal } from '../components/modals/Modals'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { exportAllPlaylists, parsePlaylistImport } from '../services/playlistIO'
import { fmtListening, topArtists, topTracks, useStats, weeklyPlays } from '../store/stats'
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
  const maxTrackPlays = Math.max(1, ...tracks.map((t) => t.plays))
  const week = weeklyPlays(stats)
  const maxWeek = Math.max(1, ...week.map((d) => d.plays))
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
                className="group flex min-h-[44px] items-center gap-3"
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
                  <span className="mt-1 block h-1 overflow-hidden rounded-full bg-line">
                    <span className="block h-full rounded-full bg-cobalt-bright transition-all duration-700" style={{ width: `${(t.plays / maxTrackPlays) * 100}%` }} />
                  </span>
                </span>
                <span className="flex-none text-[12px] font-semibold tabular-nums text-fog">
                  {t.plays} {t.plays === 1 ? 'play' : 'plays'}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-3xl border border-line bg-panel p-4 sm:p-5 lg:col-span-3">
          <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.2em] text-fog">
            <BarChart3 size={14} className="text-cobalt-bright" /> This week
          </p>
          <div className="mt-5 flex h-28 items-end gap-2 sm:gap-3" role="img" aria-label={`Plays this week: ${week.map((d) => d.plays).join(', ')}`}>
            {week.map((d, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-2">
                <span className="text-[11px] font-semibold tabular-nums text-fog">{d.plays || ''}</span>
                <div className="flex h-16 w-full items-end rounded-xl bg-ink/60 p-1">
                  <div
                    className={`w-full rounded-lg transition-all duration-700 ${d.today ? 'bg-cobalt' : 'bg-cobalt-bright/50'}`}
                    style={{ height: `${Math.max(6, (d.plays / maxWeek) * 100)}%` }}
                  />
                </div>
                <span className={`text-[11px] font-bold ${d.today ? 'text-cream' : 'text-fog'}`}>{d.label}</span>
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
  const importRef = useRef<HTMLInputElement>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const onImport = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      toast('That file is too large to import (max 5 MB)')
      return
    }
    try {
      const list = parsePlaylistImport(await file.text())
      // Skip exact duplicates (same name + same songs) so re-importing
      // the same export does not multiply playlists.
      const existing = new Set(
        library.playlists.map(
          (p) => `${p.name.toLowerCase()}|${p.tracks.map((t) => t.id).join(',')}`,
        ),
      )
      const fresh = list.filter(
        (p) => !existing.has(`${p.name.toLowerCase()}|${p.tracks.map((t) => t.id).join(',')}`),
      )
      fresh.forEach((p) => library.createPlaylistWithTracks(p.name, p.tracks, p.description))
      toast(
        fresh.length === 0
          ? 'Already imported — nothing new added'
          : fresh.length === 1
            ? `Imported “${fresh[0].name}”`
            : `Imported ${fresh.length} playlists`,
      )
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import failed')
    }
  }

  return (
    <PageShell>
      <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-2 md:px-8">
        <div>
          <p className="eyebrow">Your Library</p>
          <h1 className="mt-3 font-display text-[36px] font-semibold leading-[1.05] sm:text-[40px] text-cream md:text-[56px]">
            Made by <em className="text-cobalt-bright">you.</em>
          </h1>
        </div>
        <div className="grid w-full grid-cols-2 gap-2.5 sm:flex sm:w-auto sm:flex-wrap">
          <input ref={importRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import playlists JSON"
            onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = '' }} />
          <button className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-4 text-sm font-bold text-cream sm:px-5" onClick={() => importRef.current?.click()}>
            <Upload size={16} /> Import
          </button>
          <button className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-4 text-sm font-bold text-cream disabled:opacity-50 sm:px-5"
            disabled={!library.playlists.length}
            onClick={() => { exportAllPlaylists(library.playlists); toast('Playlists exported') }}>
            <Download size={16} /> Export
          </button>
          <button
            className="btn-cobalt col-span-2 flex min-h-[50px] items-center justify-center gap-2.5 rounded-full px-6 text-sm font-bold sm:col-span-1"
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={17} /> New playlist
          </button>
        </div>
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
            <div className="mb-3 flex gap-2.5 px-5 sm:flex-wrap sm:gap-3 md:px-8">
              <button
                className="btn-primary flex min-h-[48px] flex-1 items-center justify-center gap-2.5 rounded-full px-4 text-sm font-bold sm:flex-none sm:px-6"
                onClick={() => void player.playQueue(library.liked)}
              >
                <Play size={17} className="fill-current" /> Play liked
              </button>
              <button
                className="btn-glass flex min-h-[48px] flex-1 items-center justify-center gap-2.5 rounded-full px-4 text-sm font-bold text-cream transition hover:border-cobalt-bright sm:flex-none sm:px-6"
                onClick={() =>
                  void player.playQueue(
                    library.liked,
                    Math.floor(Math.random() * library.liked.length),
                    true,
                  )
                }
              >
                <Shuffle size={16} /> Shuffle liked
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
                onClick={() => setConfirmClear(true)}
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
      <ConfirmModal
        open={confirmClear}
        title="Clear listening history?"
        message="Your recently played songs will be removed from this device. Liked songs and playlists are not affected."
        confirmLabel="Clear history"
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          library.clearRecent()
          toast('Listening history cleared')
        }}
      />
    </PageShell>
  )
}
