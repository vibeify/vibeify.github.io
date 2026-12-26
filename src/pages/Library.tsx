import { BarChart3, Check, Clock3, Download, HardDriveDownload, Heart, Play, Plus, Shuffle, Sparkles, Trash2, Trophy, Upload } from 'lucide-react'
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlbumCard, PlaylistCover } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { cvRow } from '../components/cards/renderHelpers'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { Artwork } from '../components/common/Artwork'
import { EmptyState, InfiniteSentinel, PageShell, RowScroller, Section } from '../components/common/ui'
import { useInfiniteReveal } from '../hooks/useInfiniteScroll'
import { ConfirmModal } from '../components/modals/Modals'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { exportAllPlaylists, parsePlaylistImport } from '../services/playlistIO'
import { fmtListening, useStats, weeklyPlays } from '../store/stats'
import { useUi } from '../store/ui'
import {
  clearAllOffline, fmtMB, getOfflineArtworkUrl, reconcileOffline, removeOffline, useOffline,
} from '../services/offline'
import { useAuth } from '../store/auth'
import { isAdminUser } from '../services/admin'
import { useSiteConfig } from '../store/siteConfig'
import { backfillArtwork, cleanTitle, countLabel, creditLine, dedupe, displayArtist, sameSong, splitArtists } from '../utils/format'
import type { Track } from '../types'

// Wrapped (framer-motion) loads only when first opened.
const WrappedModal = lazy(() =>
  import('../components/common/Wrapped').then((m) => ({ default: m.WrappedModal })),
)

const StatsSection = memo(function StatsSection() {
  // Narrow selectors + memoized derivations: whole-store subscription
  // re-sorted up to 500 track/artist stats on every ~5s seconds flush.
  const totalPlays = useStats((s) => s.totalPlays)
  const totalSeconds = useStats((s) => s.totalSeconds)
  const byTrack = useStats((s) => s.byTrack)
  const byArtist = useStats((s) => s.byArtist)
  const byDay = useStats((s) => s.byDay)
  const recentCount = useLibrary((s) => s.recent.length)
  const recentPool = useLibrary((s) => s.recent)
  const likedPool = useLibrary((s) => s.liked)
  const tracks = useMemo(() => {
    // Stats are keyed by track id, so the same song from two sources
    // (catalog id vs stream id) listed twice in Top Songs. Merge
    // same-song entries, summing plays/seconds.
    const merged: typeof byTrack[string][] = []
    for (const t of Object.values(byTrack)) {
      const hit = merged.find((m) => sameSong(m, t))
      if (hit) { hit.plays += t.plays; hit.seconds += t.seconds; if (!hit.artwork) hit.artwork = t.artwork }
      else merged.push({ ...t })
    }
    const top = merged.sort((a, b) => b.plays - a.plays || b.seconds - a.seconds).slice(0, 5)
    // Backfill missing covers from on-device history/liked (no network).
    return backfillArtwork(
      top.map((t) => ({ ...t, duration: 0 })),
      [recentPool, likedPool],
    ).map((t, i) => ({ ...top[i], artwork: t.artwork }))
  }, [byTrack, recentPool, likedPool])
  const artists = useMemo(
    () => Object.values(byArtist).sort((a, b) => b.plays - a.plays || b.seconds - a.seconds).slice(0, 5),
    [byArtist],
  )
  const week = useMemo(
    () => weeklyPlays({ byDay } as Parameters<typeof weeklyPlays>[0]),
    [byDay],
  )
  // Totals are all-time on this device. History can predate stats
  // tracking (or survive a stats reset), so plays never read lower
  // than the per-track sum or the history entries actually shown.
  const trackPlays = useMemo(
    () => Object.values(byTrack).reduce((sum, t) => sum + t.plays, 0),
    [byTrack],
  )
  const effectivePlays = Math.max(totalPlays, trackPlays, recentCount)
  if (!effectivePlays) {
    return (
      <Section eyebrow="Your Sound" title="Listening Stats">
        <EmptyState title="No stats yet" hint="Play some songs — your top artists and tracks will appear here." />
      </Section>
    )
  }
  const maxArtistPlays = Math.max(1, ...artists.map((a) => a.plays))
  const maxTrackPlays = Math.max(1, ...tracks.map((t) => t.plays))
  const maxWeek = Math.max(1, ...week.map((d) => d.plays))
  return (
    <Section eyebrow="Your Sound" title="Listening Stats" subtitle="All time on this device · chart shows this week">
      <div className="grid gap-4 px-5 md:px-8 lg:grid-cols-3">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
          <div className="rounded-3xl border player-dark border-line bg-[linear-gradient(150deg,#26355c,#20211f_70%)] p-4 sm:p-5">
            <BarChart3 size={20} className="text-cobalt-bright" />
            <p className="mt-3 font-display text-[30px] font-semibold leading-none sm:text-[36px] text-cream">
              {effectivePlays}
            </p>
            <p className="mt-1.5 text-[12px] font-semibold uppercase tracking-[0.18em] text-fog">
              Songs played
            </p>
          </div>
          <div className="rounded-3xl border border-line bg-panel p-4 sm:p-5">
            <Clock3 size={20} className="text-cobalt-bright" />
            <p className="mt-3 font-display text-[30px] font-semibold leading-none sm:text-[36px] text-cream">
              {totalSeconds > 0 ? fmtListening(totalSeconds) : '—'}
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
                  <span className="block truncate text-[13px] font-semibold text-cream">{cleanTitle(t.title)}</span>
                  <span className="block truncate text-[12px] text-fog">
                    {displayArtist(t.artist)} · {fmtListening(t.seconds)}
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
})

const DownloadedSection = memo(function DownloadedSection() {
  const items = useOffline((st) => st.items)
  const playQueue = usePlayer((s) => s.playQueue)
  const isAdmin = useAuth((st) => isAdminUser(st.user))
  const downloadForAll = useSiteConfig((st) => st.downloadForAll)
  const [artUrls, setArtUrls] = useState<Record<string, string>>({})
  const list = useMemo(
    () => Object.values(items).sort((a, b) => b.savedAt - a.savedAt),
    [items],
  )
  const tracks: Track[] = useMemo(() => list.map((i) => i.track), [list])
  const totalSize = useMemo(
    () => list.reduce((sum, i) => sum + i.size, 0),
    [list],
  )
  const reveal = useInfiniteReveal({
    total: list.length,
    pageSize: 30,
    resetKey: `downloaded:${list.length}:${list[0]?.track.id ?? ''}`,
  })

  useEffect(() => { void reconcileOffline() }, [])
  useEffect(() => {
    let alive = true
    const urls: string[] = []
    void Promise.all(
      list.map(async (i) => {
        const url = await getOfflineArtworkUrl(i.track.id)
        if (url) urls.push(url)
        return [i.track.id, url] as const
      }),
    ).then((pairs) => {
      if (!alive) return
      setArtUrls(Object.fromEntries(pairs.filter(([, u]) => u) as [string, string][]))
    })
    return () => { alive = false; urls.forEach((u) => URL.revokeObjectURL(u)) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.length])

  if (!isAdmin && !downloadForAll && !list.length) return null
  return (
    <Section eyebrow="Offline" title="Downloaded">
      {list.length ? (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2.5 px-5 sm:gap-3 md:px-8">
            <button
              className="btn-primary flex min-h-[48px] flex-1 items-center justify-center gap-2.5 rounded-full px-4 text-sm font-bold sm:flex-none sm:px-6"
              onClick={() => void playQueue(tracks)}
            >
              <Play size={17} className="fill-current" /> Play downloaded
            </button>
            <button
              className="btn-glass flex min-h-[48px] flex-1 items-center justify-center gap-2.5 rounded-full px-4 text-sm font-bold text-cream transition hover:border-cobalt-bright sm:flex-none sm:px-6"
              onClick={() => void playQueue(tracks, Math.floor(Math.random() * tracks.length), true)}
            >
              <Shuffle size={16} /> Shuffle
            </button>
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-fog">
              <Check size={15} className="text-cobalt-bright" />
              {list.length} {list.length === 1 ? 'song' : 'songs'} · {fmtMB(totalSize)} on this device
            </span>
            <button
              className="flex min-h-[44px] items-center gap-2 text-[13px] font-semibold text-fog transition hover:text-cream"
              onClick={() => void clearAllOffline()}
            >
              <Trash2 size={15} /> Remove all
            </button>
          </div>
          <div className="px-2 md:px-5">
            {list.slice(0, reveal.visibleCount).map((item, i) => (
              <div key={item.track.id} style={cvRow} className="group flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition hover:bg-white/[0.04] sm:gap-3 sm:px-3">
                <button
                  onClick={() => void playQueue(tracks, i)}
                  className="relative h-12 w-12 flex-none overflow-hidden rounded-lg bg-panel"
                  aria-label={`Play ${cleanTitle(item.track.title)} offline`}
                >
                  {artUrls[item.track.id] || item.track.artwork ? (
                    <img src={artUrls[item.track.id] || item.track.artwork} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                  ) : (
                    <span aria-hidden="true" className="grid h-full place-items-center font-display text-lg text-fog">V</span>
                  )}
                  <span aria-hidden="true" className="absolute inset-0 grid place-items-center bg-black/45 opacity-0 transition group-hover:opacity-100">
                    <Play size={17} className="fill-current text-[#f2f0e9]" />
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <button
                    onClick={() => void playQueue(tracks, i)}
                    className="block w-full truncate py-0.5 text-left text-[14px] font-semibold text-cream"
                  >
                    {cleanTitle(item.track.title)}
                  </button>
                  <p className="truncate py-0.5 text-[13px] text-fog">
                    {creditLine(item.track)} · {fmtMB(item.size)}
                  </p>
                </div>
                <span className="hidden items-center gap-1 rounded-full border border-cobalt/40 bg-cobalt/[0.14] px-2.5 py-1 text-[11px] font-bold text-[#8fb0e8] sm:flex">
                  <HardDriveDownload size={12} /> Offline
                </span>
                <button
                  className="icon-btn h-11 w-11 flex-none"
                  aria-label={`Remove ${cleanTitle(item.track.title)} offline download`}
                  title="Remove offline download"
                  onClick={() => void removeOffline(item.track.id)}
                >
                  <Trash2 size={17} />
                </button>
              </div>
            ))}
            {list.length > 30 && (
              <InfiniteSentinel
                sentinelRef={reveal.sentinelRef}
                exhausted={reveal.exhausted}
                total={list.length}
              />
            )}
          </div>
        </>
      ) : (
        <EmptyState
          title="No offline downloads yet"
          hint="Save any song offline from its menu or the player — it will play here with no network."
        />
      )}
    </Section>
  )
})

export default function Library() {
  // Narrow selectors: whole-store subscription re-rendered the entire
  // page (playlists grid, liked rows, history) on ANY library change,
  // including the recent-push on every song play.
  const playlists = useLibrary((s) => s.playlists)
  const likedRaw = useLibrary((s) => s.liked)
  // Old storage can hold the same song liked via two catalog copies.
  const liked = useMemo(() => dedupe(likedRaw), [likedRaw])
  const savedAlbums = useLibrary((s) => s.savedAlbums)
  const followedRaw = useLibrary((s) => s.followedArtists)
  // Older follows may store a composite credit; show solo artists.
  const followedArtists = useMemo(
    () => [...new Map(followedRaw.flatMap((n) => splitArtists(n)).map((n) => [n.toLowerCase(), n])).values()],
    [followedRaw],
  )
  const recentRaw = useLibrary((s) => s.recent)
  const recent = useMemo(
    () =>
      backfillArtwork(dedupe(recentRaw), [
        likedRaw,
        recentRaw,
        playlists.flatMap((pl) => pl.tracks),
        savedAlbums.flatMap((a) => a.tracks),
      ]),
    [recentRaw, likedRaw, playlists, savedAlbums],
  )
  const createPlaylistWithTracks = useLibrary((s) => s.createPlaylistWithTracks)
  const removeRecent = useLibrary((s) => s.removeRecent)
  const clearRecent = useLibrary((s) => s.clearRecent)
  const [playlistsExpanded, setPlaylistsExpanded] = useState(false)
  const [albumsExpanded, setAlbumsExpanded] = useState(false)
  const [artistsExpanded, setArtistsExpanded] = useState(false)
  const playQueue = usePlayer((s) => s.playQueue)
  const setCreateOpen = useUi((s) => s.setCreatePlaylistOpen)
  const toast = useUi((s) => s.toast)
  const importRef = useRef<HTMLInputElement>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [wrappedOpen, setWrappedOpen] = useState(false)
  const [wrappedEverOpened, setWrappedEverOpened] = useState(false)
  if (wrappedOpen && !wrappedEverOpened) setWrappedEverOpened(true)
  const totalPlays = useStats((st) => st.totalPlays)
  // Liked can hold up to 1000 songs: render in pages, not all at once.
  const likedReveal = useInfiniteReveal({
    total: liked.length,
    pageSize: 30,
    resetKey: `liked:${liked.length}:${liked[0]?.id ?? ''}`,
  })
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
        playlists.map(
          (p) => `${p.name.toLowerCase()}|${p.tracks.map((t) => t.id).join(',')}`,
        ),
      )
      const fresh = list.filter(
        (p) => !existing.has(`${p.name.toLowerCase()}|${p.tracks.map((t) => t.id).join(',')}`),
      )
      fresh.forEach((p) => createPlaylistWithTracks(p.name, p.tracks, p.description))
      toast(
        fresh.length === 0
          ? 'Already imported — nothing new added'
          : fresh.length === 1
            ? `Imported “${fresh[0].name}”`
            : `Imported ${fresh.length} ${fresh.length === 1 ? 'playlist' : 'playlists'}`,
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
            <Upload size={16} /> Import playlist
          </button>
          <button className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-4 text-sm font-bold text-cream disabled:opacity-50 sm:px-5"
            disabled={!playlists.length}
            onClick={() => { exportAllPlaylists(playlists); toast('Playlists exported') }}>
            <Download size={16} /> Export playlists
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

      {totalPlays > 0 && (
        <div className="px-5 md:px-8">
          <button
            onClick={() => setWrappedOpen(true)}
            className="group relative flex min-h-[76px] w-full items-center gap-4 overflow-hidden rounded-3xl border player-dark border-cobalt/40 bg-[linear-gradient(120deg,#26355c,#20211f_72%)] px-5 py-4 text-left transition hover:border-cobalt-bright active:scale-[0.99]"
          >
            <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-cobalt-bright/30 blur-[70px]" />
            <span className="relative grid h-12 w-12 flex-none place-items-center rounded-2xl bg-cobalt text-cream shadow-lg shadow-cobalt/40">
              <Sparkles size={22} />
            </span>
            <span className="relative min-w-0 flex-1">
              <span className="block text-[16px] font-extrabold tracking-[-0.01em] text-cream">Your VIBEIFY Wrapped</span>
              <span className="block truncate text-[13px] text-fog">Your minutes, top artist and top songs — ready to share.</span>
            </span>
            <span className="relative flex-none rounded-full bg-cream px-4 py-2 text-[13px] font-bold text-ink transition group-hover:scale-105">Open</span>
          </button>
        </div>
      )}
      <Suspense fallback={null}>
        {wrappedEverOpened && (
          <WrappedModal open={wrappedOpen} onClose={() => setWrappedOpen(false)} />
        )}
      </Suspense>

      <DownloadedSection />

      <Section eyebrow="Playlists" title="My Playlists">
        {playlists.length ? (
          <>
          <div className="grid grid-cols-2 gap-4 px-5 sm:grid-cols-3 md:px-8 lg:grid-cols-4">
            {(playlistsExpanded ? playlists : playlists.slice(0, 24)).map((p) => (
              <Link key={p.id} to={`/playlist/${p.id}`} className="group">
                <PlaylistCover tracks={p.tracks} className="card-art rounded-2xl" />
                <p className="mt-3 truncate text-[14px] font-semibold text-cream">{p.name}</p>
                <p className="text-[13px] text-fog">
                  {p.tracks.length} {p.tracks.length === 1 ? 'song' : 'songs'}
                </p>
              </Link>
            ))}
          </div>
          {playlists.length > 24 && !playlistsExpanded && (
            <div className="px-5 pt-4 md:px-8">
              <button className="btn-glass flex min-h-[44px] items-center rounded-full px-5 text-sm font-bold text-cream" onClick={() => setPlaylistsExpanded(true)}>
                Show all {countLabel(playlists.length, 'playlist')}
              </button>
            </div>
          )}
        </>
        ) : (
          <EmptyState title="No playlists yet" hint="Tap New playlist and start building your sound." />
        )}
      </Section>

      <Section eyebrow="Favorites" title="Liked Songs">
        {liked.length ? (
          <>
            <div className="mb-3 flex gap-2.5 px-5 sm:flex-wrap sm:gap-3 md:px-8">
              <button
                className="btn-primary flex min-h-[48px] flex-1 items-center justify-center gap-2.5 rounded-full px-4 text-sm font-bold sm:flex-none sm:px-6"
                onClick={() => void playQueue(liked)}
              >
                <Play size={17} className="fill-current" /> Play liked
              </button>
              <button
                className="btn-glass flex min-h-[48px] flex-1 items-center justify-center gap-2.5 rounded-full px-4 text-sm font-bold text-cream transition hover:border-cobalt-bright sm:flex-none sm:px-6"
                onClick={() =>
                  void playQueue(
                    liked,
                    Math.floor(Math.random() * liked.length),
                    true,
                  )
                }
              >
                <Shuffle size={16} /> Shuffle liked
              </button>
            </div>
            <div className="px-2 md:px-5">
              {liked.slice(0, likedReveal.visibleCount).map((t, i) => (
                <TrackRow key={t.id} track={t} queue={liked} index={i} />
              ))}
              <InfiniteSentinel
                sentinelRef={likedReveal.sentinelRef}
                exhausted={likedReveal.exhausted}
                total={liked.length}
              />
            </div>
          </>
        ) : (
          <EmptyState title="Nothing liked yet" hint="Tap the heart on any song and it will live here." actionLabel="Find songs" actionTo="/search" />
        )}
      </Section>

      {savedAlbums.length > 0 && (
        <Section eyebrow="Saved" title="Saved Albums">
          <RowScroller>
            {(albumsExpanded ? savedAlbums : savedAlbums.slice(0, 24)).map((a) => (
              <AlbumCard key={a.key} album={a} />
            ))}
          </RowScroller>
          {savedAlbums.length > 24 && !albumsExpanded && (
            <div className="px-5 pt-3 md:px-8">
              <button className="btn-glass flex min-h-[44px] items-center rounded-full px-5 text-sm font-bold text-cream" onClick={() => setAlbumsExpanded(true)}>
                Show all {countLabel(savedAlbums.length, 'album')}
              </button>
            </div>
          )}
        </Section>
      )}

      {followedArtists.length > 0 && (
        <Section eyebrow="Following" title="Followed Artists">
          <div className="flex flex-wrap gap-2 px-5 md:px-8">
            {(artistsExpanded ? followedArtists : followedArtists.slice(0, 24)).map((name) => (
              <Link
                key={name}
                to={`/artist/${encodeURIComponent(name)}`}
                className="flex min-h-[52px] max-w-full items-center gap-3 rounded-full border border-line bg-panel py-1.5 pl-1.5 pr-5 text-sm font-semibold text-cream transition hover:border-cobalt-bright"
              >
                <ArtistAvatar name={name} className="h-10 w-10 flex-none" />
                <span className="truncate">{name}</span>
              </Link>
            ))}
            {followedArtists.length > 24 && !artistsExpanded && (
              <button className="btn-glass flex min-h-[44px] items-center rounded-full px-5 text-sm font-bold text-cream" onClick={() => setArtistsExpanded(true)}>
                Show all {countLabel(followedArtists.length, 'artist')}
              </button>
            )}
          </div>
        </Section>
      )}

      <Section eyebrow="History" title="Listening History">
        {recent.length ? (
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
              {recent.map((t, i) => (
                <TrackRow
                  key={`${t.id}-${i}`}
                  track={t}
                  queue={recent}
                  index={i}
                  onRemove={() => { removeRecent(t.id); toast('Removed from listening history') }}
                  removeLabel="Remove from history"
                />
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
          clearRecent()
          toast('Listening history cleared')
        }}
      />
    </PageShell>
  )
}
