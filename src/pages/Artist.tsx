import { Check, Loader2, Play, Plus, Radio, Shuffle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AlbumCard } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { Breadcrumbs, EmptyState, ErrorState, PageShell, RowScroller, Section, TrackRowSkeletons } from '../components/common/ui'
import { useInfiniteReveal } from '../hooks/useInfiniteScroll'
import { useArtistImage } from '../hooks/useArtistImage'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { friendlyApiError, isAbortError, searchArtist } from '../services/api/saavn'
import { wikipediaArtist, type WikipediaArtist } from '../services/api/freeServices'
import type { Track } from '../types'
import { countLabel, dedupe, deriveAlbums, hideUnplayable, hiResArtwork } from '../utils/format'
import { useUnplayableTick } from '../hooks/useUnplayable'

export default function ArtistPage() {
  const { name = '' } = useParams()
  // useParams already URL-decodes; decoding again throws on literal % in names.
  const decoded = name.trim()
  // Big discography pool + infinite scroll: page 0 merges iTunes(200)
  // + Deezer + Audius; scrolling loads deeper Deezer pages, deduped.
  const [rawTracks, setRawTracks] = useState<Track[]>([])
  const [loading, setLoading] = useState(!!decoded)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(true)
  const [nonce, setNonce] = useState(0)
  const [shownFor, setShownFor] = useState(decoded)
  const [albumsExpanded, setAlbumsExpanded] = useState(false)
  const [about, setAbout] = useState<WikipediaArtist | null>(null)
  if (shownFor !== decoded) {
    setShownFor(decoded); setRawTracks([]); setLoading(!!decoded)
    setError(null); setPage(0); setHasMore(true); setAlbumsExpanded(false); setAbout(null)
  }
  const retry = useCallback(() => { setLoading(true); setError(null); setPage(0); setHasMore(true); setNonce((n) => n + 1) }, [])
  useEffect(() => {
    if (!decoded) return
    const ctrl = new AbortController()
    searchArtist(decoded, 0, ctrl.signal)
      .then((t) => { if (!ctrl.signal.aborted) { setRawTracks(t); setHasMore(t.length >= 20) } })
      .catch((e) => { if (!ctrl.signal.aborted && !isAbortError(e)) setError(friendlyApiError(e)) })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false) })
    return () => ctrl.abort()
  }, [decoded, nonce])
  const artistRef = useRef(decoded)
  const rawRef = useRef<Track[]>([])
  useEffect(() => {
    artistRef.current = decoded
    rawRef.current = rawTracks
  }, [decoded, rawTracks])
  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasMore || !decoded) return
    const forArtist = decoded
    setLoadingMore(true)
    try {
      const next = page + 1
      const more = await searchArtist(forArtist, next)
      // Navigated to another artist mid-fetch: never graft this
      // artist's songs onto the new page.
      if (artistRef.current !== forArtist) return
      const merged = dedupe([...rawRef.current, ...more])
      setPage(next)
      setRawTracks(merged)
      if (merged.length === rawRef.current.length || more.length < 10 || next >= 8) setHasMore(false)
    } catch {
      if (artistRef.current === forArtist) setHasMore(false)
    } finally {
      if (artistRef.current === forArtist) setLoadingMore(false)
    }
  }, [decoded, hasMore, loading, loadingMore, page])
  // Stamp the page artist as primary so credit lines (rows + player)
  // show them first instead of truncating them behind composers etc.
  // Memoized: this map (new track objects) + deriveAlbums previously
  // reran on every render, defeating every row/card memo below.
  const unplayableTick = useUnplayableTick()
  const tracks = useMemo(
    () =>
      hideUnplayable(rawTracks).map((t) => {
        const credit = t.artist
          .split(',')
          .map((x) => x.trim())
          .find((x) => x.toLowerCase() === decoded.toLowerCase())
        return credit ? { ...t, primaryArtist: credit } : t
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tick drops newly-unresolvable songs live
    [rawTracks, decoded, unplayableTick],
  )
  const playQueue = usePlayer((s) => s.playQueue)
  const startArtistRadio = usePlayer((s) => s.startArtistRadio)
  // Narrow selectors, not the whole library store: any library change
  // (recent push on every play, a like elsewhere) used to re-render
  // this entire page and its hundreds of rows.
  const followedArtists = useLibrary((s) => s.followedArtists)
  const toggleFollow = useLibrary((s) => s.toggleFollow)
  const toast = useUi((s) => s.toast)
  const following = followedArtists.includes(decoded)
  const albums = useMemo(() => deriveAlbums(tracks), [tracks])
  // Progressive rendering: page 0 alone can hold ~200 tracks and
  // scrolling fetches up to 8 more pages. Reveal 30 at a time; once
  // everything loaded is shown, the sentinel fetches the next page
  // (same trigger point as the old fetch-only sentinel).
  const reveal = useInfiniteReveal({
    total: tracks.length,
    pageSize: 30,
    resetKey: decoded,
    canLoadMore: hasMore && !loading,
    onLoadMore: () => void loadMore(),
  })
  // Real artist photo for the header — never a song poster.
  const artistImage = useArtistImage(decoded)
  // Wikipedia biography (no key, cached 30 days). Loads alongside the
  // catalog, never blocks it; absent page = no About section.
  useEffect(() => {
    if (!decoded) return
    const ctrl = new AbortController()
    wikipediaArtist(decoded, ctrl.signal)
      .then((w) => { if (!ctrl.signal.aborted) setAbout(w) })
      .catch(() => {})
    return () => ctrl.abort()
  }, [decoded])

  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Artists', to: '/explore' }, { label: decoded }]} />
      <div className="relative mx-5 mt-4 overflow-hidden rounded-[28px] border player-dark border-line bg-[linear-gradient(150deg,#26355c,#20211f_65%)] md:mx-8">
        {artistImage.status === 'ready' && (
          <img
            src={hiResArtwork(artistImage.src, 250)}
            alt=""
            aria-hidden="true"
            loading="lazy" decoding="async" fetchPriority="low" className="absolute inset-0 h-full w-full scale-110 object-cover object-top opacity-35 blur-md"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/55 to-transparent" />
        <div className="relative px-5 pb-6 pt-6 sm:px-6 sm:pb-8 sm:pt-8 md:px-10 md:pt-14">
          <div className="flex items-end gap-4 sm:gap-5 md:gap-7">
            <ArtistAvatar
              name={decoded}
              eager
              className="h-20 w-20 flex-none shadow-2xl shadow-black/60 ring-4 ring-ink/40 sm:h-28 sm:w-28 md:h-44 md:w-44"
            />
            <div className="min-w-0 flex-1 pb-1">
              <p className="eyebrow">Artist</p>
              <h1 className="mt-2 break-words font-display text-[30px] font-semibold leading-[1.02] text-cream sm:text-[40px] md:text-[68px]">
                {decoded || 'Artist'}
              </h1>
              {!loading && !error && tracks.length > 0 && (
                <p className="mt-2 text-[13px] font-medium text-silver">
                  {countLabel(tracks.length, 'popular track')} in the catalog
                  {albums.length > 0 && ` · ${albums.length} ${albums.length === 1 ? 'album' : 'albums'}`}
                </p>
              )}
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2.5 sm:mt-6 sm:flex sm:flex-wrap sm:gap-3">
            <button
              className="btn-primary flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() => void playQueue(tracks)}
            >
              <Play size={18} className="fill-current" /> Play popular
            </button>
            <button
              className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm text-cream transition hover:bg-ink/70 disabled:opacity-50"
              disabled={!tracks.length}
              onClick={() => void playQueue(tracks, Math.floor(Math.random() * tracks.length), true)}
            >
              <Shuffle size={17} /> Shuffle
            </button>
            <button
              className={`flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm transition ${
                following ? 'bg-cobalt text-cream' : 'border border-cream/25 bg-ink/40 text-cream hover:bg-ink/70'
              }`}
              aria-pressed={following}
              disabled={!decoded}
              onClick={() =>
                toast(toggleFollow(decoded) ? `Following ${decoded}` : `Unfollowed ${decoded}`)
              }
            >
              {following ? <Check size={17} /> : <Plus size={17} />}
              {following ? 'Following' : 'Follow'}
            </button>
            <button
              className="btn-glass flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm text-cream transition hover:bg-ink/70 disabled:opacity-50"
              disabled={!decoded}
              onClick={() => void startArtistRadio(decoded)}
            >
              <Radio size={17} /> Start radio
            </button>
          </div>
        </div>
      </div>

      <Section eyebrow="Essential" title="Popular Tracks">
        <div className="px-2 md:px-5">
          {loading ? (
            <TrackRowSkeletons count={6} />
          ) : error ? (
            <ErrorState message={error} onRetry={retry} />
          ) : !tracks.length ? (
            <EmptyState
              title={decoded ? 'Artist not found' : 'No artist selected'}
              hint="The catalog returned no tracks for this artist."
              actionLabel="Explore music"
              actionTo="/explore"
            />
          ) : (
            tracks.slice(0, reveal.visibleCount).map((t, i) => (
              <TrackRow key={t.id} track={t} queue={tracks} index={i} />
            ))
          )}
          {!loading && !error && tracks.length > 0 && (
            <div ref={reveal.sentinelRef} className="flex justify-center py-6" aria-live="polite">
              {reveal.hasMore ? (
                <button className="btn-glass flex items-center gap-2 rounded-full px-6 py-3 text-sm font-bold text-cream disabled:opacity-60" disabled={loadingMore} onClick={() => reveal.revealMore()}>
                  {loadingMore && <Loader2 size={16} className="animate-spin" />}
                  {loadingMore ? 'Loading more songs…' : 'Load more songs'}
                </button>
              ) : (
                <p className="text-[13px] text-silver">{countLabel(tracks.length, 'song')} in the catalog</p>
              )}
            </div>
          )}
        </div>
      </Section>

      {albums.length > 0 && (
        <Section eyebrow="Discography" title="Albums & Singles">
          <RowScroller>
            {(albumsExpanded ? albums : albums.slice(0, 24)).map((a) => (
              <AlbumCard key={a.key} album={a} />
            ))}
          </RowScroller>
          {albums.length > 24 && !albumsExpanded && (
            <div className="px-5 pt-3 md:px-8">
              <button
                className="btn-glass flex min-h-[44px] items-center rounded-full px-5 text-sm font-bold text-cream"
                onClick={() => setAlbumsExpanded(true)}
              >
                Show all {countLabel(albums.length, 'album')}
              </button>
            </div>
          )}
        </Section>
      )}
      {about && (
        <Section eyebrow="About" title={`About ${decoded}`}>
          <div className="px-5 md:px-8">
            <p className="max-w-3xl text-[14px] leading-relaxed text-silver">{about.bio}</p>
            <a
              href={about.url}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex min-h-[44px] items-center text-[13px] font-bold text-cream underline decoration-cream/30 underline-offset-4"
            >
              Read more on Wikipedia
            </a>
          </div>
        </Section>
      )}
    </PageShell>
  )
}
