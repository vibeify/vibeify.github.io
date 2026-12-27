import { Clock3, Flame, Heart, History, Pause, Play, RotateCcw, Shuffle, Sparkles } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlbumCard, ArtistCard, MoodCard } from '../components/cards/CollectionCards'
import { TrackCard } from '../components/cards/TrackCard'
import { sameTrackList } from '../components/cards/renderHelpers'
import { AdSlot } from '../components/common/AdSlot'
import { Artwork } from '../components/common/Artwork'
import { InviteCard } from '../components/common/Growth'
import { CardSkeletons, Deferred, ErrorState, PageShell, RowScroller, Section } from '../components/common/ui'
import { useRecommendations } from '../hooks/useRecommendations'
import { useTracks } from '../hooks/useTracks'
import { COLLECTIONS, englishHits } from '../services/api/saavn'
import type { RecoMix, RecoTrack } from '../services/recommend'
import { useAuth } from '../store/auth'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useRecommendation } from '../store/recommendation'
import type { Track } from '../types'
import { artworkKey, cleanTitle, countLabel, creditLine, dedupe, deriveAlbums, deriveArtists, fmtTime, makeSongIndex, preferFullLength, sameSong, sortByFreshness, splitArtists, withoutSongs } from '../utils/format'
import { shouldRefreshSnapshot } from '../utils/stableInputs.ts'

/** Gentle staggered fade-up as each home section scrolls into view. */
function Reveal({ children }: { children: ReactNode }) {
  // No framer whileInView observers on ~18 sections (scroll jank on
  // phones and desktop alike); card stagger CSS carries the motion.
  return <div>{children}</div>
}

const TrackSection = memo(function TrackSection({
  eyebrow, title, subtitle, slug, tracks, loading, error, retry,
}: {
  eyebrow: string
  title: string
  subtitle?: string
  slug: string
  /** Already cross-row deduped by Home — this row shows nothing that
   *  appeared in any row above it. */
  tracks: Track[]
  loading: boolean
  error: string | null
  retry: () => void
}) {
  if (!loading && !error && !tracks.length) return null
  return (
    <Reveal>
      <Section eyebrow={eyebrow} title={title} subtitle={subtitle} to={`/collection/${slug}`}>
        {loading ? (
          <CardSkeletons />
        ) : error ? (
          <ErrorState message={error} onRetry={retry} />
        ) : (
          <RowScroller>
            {tracks.map((t) => (
              <TrackCard key={t.id} track={t} queue={tracks} />
            ))}
          </RowScroller>
        )}
      </Section>
    </Reveal>
  )
}, (a, b) =>
  a.eyebrow === b.eyebrow && a.title === b.title && a.subtitle === b.subtitle &&
  a.slug === b.slug && a.loading === b.loading && a.error === b.error &&
  a.retry === b.retry && sameTrackList(a.tracks, b.tracks))

/** Compact Spotify-style tile: artwork left, title/artist, play on hover/tap. */
const QuickPickTile = memo(function QuickPickTile({ track, queue, tag }: { track: Track; queue: Track[]; tag: string }) {
  const playTrack = usePlayer((s) => s.playTrack)
  const toggle = usePlayer((s) => s.toggle)
  const isCurrent = usePlayer((s) => s.current?.id === track.id)
  const playing = usePlayer((s) => s.current?.id === track.id && s.playing)
  return (
    <button
      onClick={() => (isCurrent ? void toggle() : void playTrack(track, queue))}
      aria-label={`${playing ? 'Pause' : 'Play'} ${cleanTitle(track.title)}`}
      className={`group flex min-h-[78px] items-stretch gap-2.5 overflow-hidden sm:min-h-[84px] sm:gap-3 rounded-2xl border text-left transition duration-300 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-black/50 active:scale-[0.99] ${
        isCurrent ? 'border-cobalt/60 bg-cobalt/[0.16]' : 'border-line bg-panel/80 hover:border-cream/20 hover:bg-panel2'
      }`}
    >
      <span className="relative w-[52px] flex-none self-stretch overflow-hidden bg-panel2 sm:w-16 md:w-[72px]">
        {track.artwork ? (
          <Artwork src={track.artwork} className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.07]" />
        ) : (
          <span className="grid h-full place-items-center font-display text-2xl text-fog">V</span>
        )}
        <span className="absolute inset-0 grid place-items-center bg-black/45 text-[#f2f0e9] opacity-0 transition duration-300 group-hover:opacity-100">
          {playing ? <Pause size={20} className="fill-current" /> : <Play size={20} className="ml-0.5 fill-current" />}
        </span>
      </span>
      <span className="min-w-0 flex-1 self-center py-2 pr-2">
        <span className={`line-clamp-2 block break-words text-[14px] font-semibold leading-snug ${isCurrent ? 'text-cobalt-bright' : 'text-cream'}`}>
          {cleanTitle(track.title)}
        </span>
        <span className="mt-0.5 line-clamp-2 block break-words text-[12px] leading-snug text-fog">{creditLine(track)}</span>
        <span className="mt-1 hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-fog/80 sm:block">{tag}</span>
      </span>
      <span className="hidden flex-none self-center pr-3 sm:block">
        {playing ? (
          <span className="grid h-9 w-9 place-items-center rounded-full bg-cobalt text-cream shadow-lg shadow-black/50">
            <Pause size={15} className="fill-current" />
          </span>
        ) : (
          <span className="grid h-9 w-9 place-items-center rounded-full bg-cream text-ink opacity-0 shadow-lg shadow-black/50 transition duration-300 group-hover:opacity-100">
            <Play size={15} className="ml-0.5 fill-current" />
          </span>
        )}
      </span>
    </button>
  )
}, (a, b) => a.track.id === b.track.id && a.track.artwork === b.track.artwork &&
  a.tag === b.tag && sameTrackList(a.queue, b.queue))

/** Continue-listening card; the current track shows its real progress. */
const ContinueCard = memo(function ContinueCard({ track, queue }: { track: Track; queue: Track[] }) {
  const playTrack = usePlayer((s) => s.playTrack)
  const toggle = usePlayer((s) => s.toggle)
  const isCurrent = usePlayer((s) => s.current?.id === track.id)
  const playing = usePlayer((s) => s.current?.id === track.id && s.playing)
  const progress = usePlayer((s) => (s.current?.id === track.id ? Math.floor(s.progress) : 0))
  const duration = usePlayer((s) => (s.current?.id === track.id ? s.duration : 0)) || track.duration
  const pct = isCurrent && duration > 0 ? Math.min(100, Math.max(0, (progress / duration) * 100)) : 0
  return (
    <button
      onClick={() => (isCurrent ? void toggle() : void playTrack(track, queue))}
      aria-label={`${playing ? 'Pause' : 'Resume'} ${cleanTitle(track.title)}`}
      className={`group w-[232px] flex-none snap-start sm:w-[248px] overflow-hidden rounded-2xl border text-left transition duration-300 hover:-translate-y-1 hover:shadow-2xl hover:shadow-black/60 md:w-[280px] ${
        isCurrent ? 'border-cobalt/60 bg-cobalt/[0.14]' : 'border-line bg-panel hover:border-cream/20'
      }`}
    >
      <span className="flex items-center gap-3 p-3">
        <span className="relative h-16 w-16 flex-none overflow-hidden rounded-xl bg-panel2">
          {track.artwork ? (
            <Artwork src={track.artwork} className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.07]" />
          ) : (
            <span className="grid h-full place-items-center font-display text-2xl text-fog">V</span>
          )}
          <span className="absolute inset-0 grid place-items-center bg-black/45 text-[#f2f0e9] opacity-0 transition duration-300 group-hover:opacity-100">
            {playing ? <Pause size={20} className="fill-current" /> : <Play size={20} className="ml-0.5 fill-current" />}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[14px] font-semibold ${isCurrent ? 'text-cobalt-bright' : 'text-cream'}`}>
            {cleanTitle(track.title)}
          </span>
          <span className="mt-0.5 block truncate text-[12px] text-fog">{creditLine(track)}</span>
          <span className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-fog">
            {playing ? (
              <>
                <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full bg-cobalt-bright" /> Playing now
              </>
            ) : isCurrent && progress > 1 ? (
              <>
                <History size={12} /> {fmtTime(progress)} of {fmtTime(duration)}
              </>
            ) : (
              <>
                <Clock3 size={12} /> {fmtTime(track.duration)} · Resume
              </>
            )}
          </span>
        </span>
      </span>
      <span className="block h-1 bg-line/70">
        <span
          className="block h-full rounded-r-full bg-gradient-to-r from-cobalt to-cobalt-bright transition-[width] duration-500"
          style={{ width: isCurrent ? `${pct}%` : '0%' }}
        />
      </span>
    </button>
  )
}, (a, b) => a.track.id === b.track.id && a.track.artwork === b.track.artwork &&
  a.track.duration === b.track.duration && sameTrackList(a.queue, b.queue))

const MOODS: { slug: string; tone: string }[] = [
  { slug: 'romantic', tone: '#4a2e35' },
  { slug: 'party', tone: '#54401f' },
  { slug: 'chill', tone: '#2a4038' },
  { slug: 'late-night', tone: '#26263a' },
  { slug: 'workout', tone: '#3d2c2c' },
  { slug: 'nostalgic', tone: '#4a3a28' },
  { slug: 'happy', tone: '#3d4a2a' },
  { slug: 'focus', tone: '#2e3a4a' },
]

const MoodTile = memo(function MoodTile({ slug, tone, artwork }: { slug: string; tone: string; artwork?: string }) {
  const c = COLLECTIONS[slug]
  return (
    <Link
      to={`/collection/${slug}`}
      className="group relative h-[108px] overflow-hidden rounded-2xl border border-line transition duration-300 hover:-translate-y-1 hover:shadow-2xl hover:shadow-black/60 sm:h-[118px] md:h-[132px]"
      style={{ background: `linear-gradient(140deg, ${tone}, #20211f 82%)` }}
    >
      {artwork && (
        <Artwork
          src={artwork}
          className="absolute inset-0 h-full w-full object-cover opacity-40 transition duration-700 group-hover:scale-[1.08] group-hover:opacity-55"
        />
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-ink/85 via-ink/25 to-transparent" />
      <span className="absolute inset-x-0 bottom-0 p-3.5 md:p-5">
        <span className="block truncate font-display text-[20px] font-semibold leading-tight text-cream md:text-[24px]">
          {c.title}
        </span>
        <span className="mt-0.5 line-clamp-1 block text-[12px] text-silver">{c.blurb}</span>
      </span>
      <span aria-hidden="true" className="absolute bottom-4 right-4 grid h-10 w-10 translate-y-1 place-items-center rounded-full bg-cream text-ink opacity-0 shadow-lg shadow-black/50 transition duration-300 group-hover:translate-y-0 group-hover:opacity-100">
        <Play size={16} className="ml-0.5 fill-current" />
      </span>
    </Link>
  )
})

/** Personalized recommendation row with explainability chips. */
const RecoSection = memo(function RecoSection({
  eyebrow, title, subtitle, items, loading, to,
}: {
  eyebrow: string
  title: string
  subtitle?: string
  items: RecoTrack[]
  loading: boolean
  /** See-all destination, matching TrackSection/Trending rails. */
  to: string
}) {
  const queue = useMemo(() => items.map((r) => r.track), [items])
  if (!loading && !items.length) return null
  return (
    <Reveal>
      <Section eyebrow={eyebrow} title={title} subtitle={subtitle} to={to}>
        {loading && !items.length ? (
          <CardSkeletons />
        ) : (
          <RowScroller>
            {items.map((r) => (
              <TrackCard key={r.track.id} track={r.track} queue={queue} reason={r.reason} />
            ))}
          </RowScroller>
        )}
      </Section>
    </Reveal>
  )
}, (a, b) =>
  a.eyebrow === b.eyebrow && a.title === b.title && a.subtitle === b.subtitle &&
  a.loading === b.loading && a.to === b.to &&
  a.items.length === b.items.length &&
  a.items.every((r, i) => r.track.id === b.items[i].track.id &&
    r.track.artwork === b.items[i].track.artwork && r.reason === b.items[i].reason))

/** Spotify-style Made For You playlist card: collage cover, mix name, artists, play. */
const MixCard = memo(function MixCard({ mix, covers }: { mix: RecoMix; covers: string[] }) {
  const playQueue = usePlayer((s) => s.playQueue)
  const tracks = useMemo(() => mix.tracks.map((r) => r.track), [mix])
  return (
    <button
      onClick={() => void playQueue(tracks)}
      aria-label={`Play ${mix.title}`}
      className="group w-[168px] flex-none snap-start overflow-hidden rounded-2xl border border-line bg-panel text-left transition duration-300 hover:-translate-y-1 hover:border-cream/20 hover:shadow-2xl hover:shadow-black/60 sm:w-[190px] md:w-[210px]"
    >
      <span className="relative block aspect-square overflow-hidden" style={{ background: `linear-gradient(150deg, ${mix.accent}, #171817 88%)` }}>
        {covers.length > 1 ? (
          <span className="grid h-full grid-cols-2">
            {covers.map((src) => <span key={src} className="block h-full min-h-0 overflow-hidden"><Artwork src={src} className="h-full w-full opacity-90 transition duration-700 group-hover:scale-[1.05]" /></span>)}
          </span>
        ) : covers[0] ? (
          <Artwork src={covers[0]} className="h-full w-full object-cover opacity-90 transition duration-700 group-hover:scale-[1.05]" />
        ) : null}
        <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20" />
        <span className="absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.2em] text-[#f2f0e9]">VIBEIFY</span>
        <span className="absolute inset-x-3 bottom-3 font-display text-[21px] font-semibold leading-[1.05] text-cream drop-shadow">{mix.title}</span>
        <span aria-hidden="true" className="absolute bottom-3 right-3 grid h-11 w-11 translate-y-1 place-items-center rounded-full bg-cream text-ink opacity-0 shadow-xl shadow-black/60 transition duration-300 group-hover:translate-y-0 group-hover:opacity-100">
          <Play size={17} className="ml-0.5 fill-current" />
        </span>
      </span>
      <span className="block p-3.5">
        <span className="line-clamp-2 block min-h-[34px] text-[12.5px] leading-snug text-fog">{mix.subtitle}</span>
        <span className="mt-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-cobalt-bright">{countLabel(tracks.length, 'song')} · Updated for you</span>
      </span>
    </button>
  )
}, (a, b) =>
  a.mix.id === b.mix.id && a.mix.title === b.mix.title &&
  a.mix.subtitle === b.mix.subtitle && a.mix.accent === b.mix.accent &&
  a.mix.tracks.length === b.mix.tracks.length &&
  a.covers.length === b.covers.length &&
  a.covers.every((c, i) => c === b.covers[i]) &&
  a.mix.tracks.every((r, i) => r.track.id === b.mix.tracks[i].track.id))


/** Cold-start taste picker: guests pick a few artists and the mixes
 *  personalize immediately — no account or listening history needed. */
const TASTE_ARTISTS = [
  'Arijit Singh', 'Shreya Ghoshal', 'Diljit Dosanjh', 'AP Dhillon',
  'Pritam', 'Anuv Jain', 'Badshah', 'Sunidhi Chauhan',
  'Prateek Kuhad', 'Pawan Singh', 'Ed Sheeran', 'Taylor Swift',
]
const TastePicker = memo(function TastePicker() {
  const [picked, setPicked] = useState<string[]>([])
  const setTasteArtists = useRecommendation((st) => st.setTasteArtists)
  const dismiss = useRecommendation((st) => st.dismissTastePicker)
  const toggle = (name: string) =>
    setPicked((cur) => (cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name].slice(0, 8)))
  return (
    <Reveal>
      <Section
        eyebrow="New here?"
        title="Pick a few favourites"
        subtitle="Tell us who you love and your mixes become personal right away"
      >
        <div className="mx-5 rounded-2xl border border-line bg-panel/80 p-4 md:mx-8 md:p-5">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Pick favourite artists">
            {TASTE_ARTISTS.map((name) => {
              const active = picked.includes(name)
              return (
                <button
                  key={name}
                  aria-pressed={active}
                  onClick={() => toggle(name)}
                  className={`min-h-[44px] rounded-full border px-4 text-[13px] font-semibold transition active:scale-95 ${
                    active
                      ? 'border-cobalt-bright bg-cobalt/[0.18] text-cream'
                      : 'border-line text-fog hover:border-cream/30 hover:text-cream'
                  }`}
                >
                  {name}
                </button>
              )
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              className="btn-cobalt flex min-h-[44px] items-center rounded-full px-6 text-sm font-bold disabled:opacity-50"
              disabled={!picked.length}
              onClick={() => setTasteArtists(picked)}
            >
              Personalize my mixes{picked.length ? ` (${picked.length})` : ''}
            </button>
            <button
              className="flex min-h-[44px] items-center rounded-full border border-line px-5 text-sm font-bold text-cream transition hover:border-cobalt-bright"
              onClick={dismiss}
            >
              Skip for now
            </button>
          </div>
        </div>
      </Section>
    </Reveal>
  )
})


export default function Home() {
  const trending = useTracks(COLLECTIONS.trending.query, 18)
  const newReleases = useTracks(COLLECTIONS['new-releases'].query, 14, 900)
  const punjabi = useTracks(COLLECTIONS.punjabi.query, 14, 1800)
  const romantic = useTracks(COLLECTIONS.romantic.query, 14, 2600)
  const [englishNonce, setEnglishNonce] = useState(0)
  const [englishState, setEnglishState] = useState<{ nonce: number; tracks: Track[]; error: boolean }>({
    nonce: -1,
    tracks: [],
    error: false,
  })
  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => { if (alive) englishHits()
      .then((t) => {
        if (alive) setEnglishState({ nonce: englishNonce, tracks: preferFullLength(t, 8), error: false })
      })
      .catch(() => {
        if (alive) setEnglishState({ nonce: englishNonce, tracks: [], error: true })
      }) }, 3400)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [englishNonce])
  const englishRetry = useCallback(() => setEnglishNonce((n) => n + 1), [])
  const english = {
    tracks: englishState.nonce === englishNonce ? englishState.tracks : [],
    loading: englishState.nonce !== englishNonce,
    error: englishState.nonce === englishNonce && englishState.error
      ? 'Could not load English hits. Check your connection and try again.'
      : null,
    retry: englishRetry,
  }
  const verifiedUser = useAuth((s) => s.user)
  // Mount-time library snapshot for every Home row. Playing a song
  // pushes it into `recent` (and liking changes `liked`); subscribing
  // rows to those arrays rebuilt Quick Picks / Jump Back In / Continue
  // and the whole cross-row claim on every play, so the page visibly
  // refreshed and shuffled while listening. Rows now stay exactly as
  // they were when Home opened; the snapshot refreshes only when the
  // signed-in account changes, and fresh history shows next visit.
  const [snapshot, setSnapshot] = useState(() => {
    const lib = useLibrary.getState()
    return {
      uid: useAuth.getState().user?.uid ?? null,
      recent: lib.recent, liked: lib.liked,
      savedAlbums: lib.savedAlbums, followedArtists: lib.followedArtists,
    }
  })
  const currentUid = verifiedUser?.uid ?? null
  if (shouldRefreshSnapshot(snapshot.uid, currentUid)) {
    const lib = useLibrary.getState()
    setSnapshot({
      uid: currentUid,
      recent: lib.recent, liked: lib.liked,
      savedAlbums: lib.savedAlbums, followedArtists: lib.followedArtists,
    })
  }
  const { recent, liked, savedAlbums, followedArtists } = snapshot
  // Cloud library merges a moment after login; refresh the snapshot
  // once shortly after an account change so synced likes/history
  // appear without waiting for the next visit. Playback never does this.
  useEffect(() => {
    if (!currentUid) return
    const t = setTimeout(() => {
      const lib = useLibrary.getState()
      setSnapshot((prev) => prev.uid === currentUid
        ? { uid: currentUid, recent: lib.recent, liked: lib.liked, savedAlbums: lib.savedAlbums, followedArtists: lib.followedArtists }
        : prev)
    }, 3500)
    return () => clearTimeout(t)
  }, [currentUid])
  const cachedUser = useAuth((s) => s.cachedUser)
  const authLoading = useAuth((s) => s.loading)
  const user = verifiedUser ?? (authLoading ? cachedUser : null)
  const playQueue = usePlayer((s) => s.playQueue)
  const playTrack = usePlayer((s) => s.playTrack)
  const { bundle: reco, loading: recoLoading } = useRecommendations()
  const tasteArtists = useRecommendation((s) => s.tasteArtists)
  const tasteDismissed = useRecommendation((s) => s.tastePickerDismissed)
  const personalizedOn = useRecommendation((s) => s.personalized)
  const daily = useMemo(() => reco?.dailyMix.map((r) => r.track) || [], [reco])

  const trendingTracks = useMemo(() => dedupe(preferFullLength(trending.tracks)), [trending.tracks])
  const hero = trendingTracks[0]
  const collage = useMemo(
    () => [...new Set(trendingTracks.map((t) => t.artwork).filter(Boolean))].slice(0, 4),
    [trendingTracks],
  )
  const artists = useMemo(
    () => deriveArtists([...trendingTracks, ...daily]).slice(0, 18),
    [trendingTracks, daily],
  )
  const madeForYou = useMemo(() => reco?.madeForYou || [], [reco])

  // Jump back in: albums/artists from the user's own history first
  // (saved/followed, then recent+liked), never generic chart filler.
  const jumpAlbums = useMemo(() => {
    const seen = new Set<string>()
    const out = []
    for (const a of [...savedAlbums, ...deriveAlbums([...recent, ...liked])]) {
      const key = a.title.toLowerCase()
      if (seen.has(key) || !a.title.trim()) continue
      seen.add(key)
      out.push(a)
      if (out.length >= 8) break
    }
    return out
  }, [savedAlbums, recent, liked])
  const jumpArtists = useMemo(() => {
    const fromHistory = deriveArtists([...recent, ...liked])
    const seen = new Set<string>()
    const out = []
    for (const name of followedArtists.flatMap((n) => splitArtists(n))) {
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(fromHistory.find((a) => a.name.toLowerCase() === key) || { name, tracks: [] })
    }
    for (const a of fromHistory) {
      const key = a.name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(a)
      if (out.length >= 8) break
    }
    return out.slice(0, 8)
  }, [followedArtists, recent, liked])

  // Quick Picks: interleave recent, liked and trending so the grid feels
  // personal first, fresh second. The candidate pool is deliberately
  // much wider than the 8 tiles (daily mix + genre rows as backfill):
  // cross-row song/artwork dedupe below can reject several candidates,
  // and the grid must still fill all 8 cells instead of leaving an
  // empty slot in the last row.
  const quickPicks = useMemo(() => {
    const sources: { tracks: Track[]; tag: string }[] = [
      { tracks: recent, tag: 'Recent' },
      { tracks: liked, tag: 'Liked' },
      { tracks: trendingTracks, tag: 'Trending' },
      { tracks: daily, tag: 'For you' },
      { tracks: preferFullLength(newReleases.tracks), tag: 'New' },
      { tracks: preferFullLength(romantic.tracks), tag: 'Romantic' },
      { tracks: preferFullLength(punjabi.tracks), tag: 'Punjabi' },
    ]
    const picks: { track: Track; tag: string }[] = []
    for (let i = 0; picks.length < 28 && i < 40; i++) {
      for (const { tracks, tag } of sources) {
        const t = tracks[i]
        if (!t || picks.length >= 28) continue
        if (picks.some((x) => sameSong(x.track, t))) continue
        picks.push({ track: t, tag })
      }
    }
    return picks
  }, [recent, liked, trendingTracks, daily, newReleases.tracks, romantic.tracks, punjabi.tracks])

  // Cross-row dedupe: every track row on Home claims its songs in
  // visual order, and each later row filters out everything already
  // claimed above it (same-song test, so remix/cover copies count).
  // A song therefore appears in exactly one row on the whole screen —
  // no repeats between Quick Picks, Picked, Because, Continue,
  // Trending, genre rows or Liked, and genre rows no longer repeat
  // each other either.
  const rows = useMemo(() => {
    const claimedIdx = makeSongIndex(hero ? [hero] : [])
    const claimed = claimedIdx.list
    const claim = (...ts: Track[]) => { for (const x of ts) claimedIdx.add(x) }
    const isClaimed = (x: { title: string; artist: string }) => claimedIdx.has(x)
    // Because-row seeds are headings further down: claim them FIRST,
    // or the seed song also appears as a card in Quick Picks / Picked
    // / Continue above its own heading (same song, two places).
    for (const row of reco?.becauseRows || []) {
      if (!isClaimed(row.seed)) claim(row.seed)
    }
    // Artwork uniqueness across Home: the catalog often gives unrelated
    // tracks one generic compilation poster ("Trending Love Songs",
    // "Romantic Classics"). A poster already shown for a different song
    // is swapped for the track's own album cover when that is distinct;
    // otherwise the track is skipped and the next candidate fills the
    // slot, so no two cards on screen share identical artwork.
    const claimedArtwork = new Set<string>()
    // Hero poster + tilted collage are on screen above every row, so
    // their artwork is claimed first — no card below repeats it.
    if (hero?.artwork) claimedArtwork.add(artworkKey(hero.artwork))
    for (const art of collage) claimedArtwork.add(artworkKey(art))
    const resolveArtwork = (track: Track): Track | null => {
      if (!track.artwork || !claimedArtwork.has(artworkKey(track.artwork))) {
        if (track.artwork) claimedArtwork.add(artworkKey(track.artwork))
        return track
      }
      const album = track.albumArtwork
      if (album && artworkKey(album) !== artworkKey(track.artwork) && !claimedArtwork.has(artworkKey(album))) {
        claimedArtwork.add(artworkKey(album))
        return { ...track, artwork: album }
      }
      return null
    }
    const take = (tracks: Track[], limit = 14) => {
      const row: Track[] = []
      for (const t of withoutSongs(tracks, claimed)) {
        if (row.length >= limit) break
        const resolved = resolveArtwork(t)
        if (resolved) row.push(resolved)
      }
      claim(...row)
      return row
    }
    const takeReco = (items: RecoTrack[], limit = 14) => {
      const row: RecoTrack[] = []
      for (const r of items) {
        if (row.length >= limit) break
        if (isClaimed(r.track)) continue
        if (row.some((x) => sameSong(x.track, r.track))) continue
        const resolved = resolveArtwork(r.track)
        if (resolved) row.push(resolved === r.track ? r : { ...r, track: resolved })
      }
      claim(...row.map((r) => r.track))
      return row
    }
    const quickAll: typeof quickPicks = []
    for (const pick of quickPicks) {
      if (quickAll.length >= 8) break
      if (isClaimed(pick.track)) continue
      const resolved = resolveArtwork(pick.track)
      if (resolved) quickAll.push(resolved === pick.track ? pick : { ...pick, track: resolved })
    }
    // Complete rows only: the grid is 2-up on phones and 4-up on
    // desktop, so 5-7 tiles would leave an empty cell — trim to 4
    // (the trimmed songs stay unclaimed and can appear in rows below).
    const quick = quickAll.length > 4 && quickAll.length < 8 ? quickAll.slice(0, 4) : quickAll
    // Trimmed tiles are not shown: release their artwork claims so the
    // songs can still appear (with their poster) in a row below.
    for (const pick of quickAll.slice(quick.length)) {
      if (pick.track.artwork) claimedArtwork.delete(artworkKey(pick.track.artwork))
    }
    claim(...quick.map((pick) => pick.track))
    // Your Mixes sits above Picked for You: its collage covers claim
    // artwork from the same pool, so no mix cover repeats a song card
    // (or another mix) anywhere on Home.
    const mixCards = [reco?.discoverWeekly, reco?.releaseRadar, ...(reco?.dailyMixes || []), reco?.onRepeat]
      .filter((m): m is RecoMix => !!m)
      .map((mix) => {
        const covers: string[] = []
        for (const r of mix.tracks) {
          const art = r.track.artwork
          if (!art || claimedArtwork.has(artworkKey(art))) continue
          claimedArtwork.add(artworkKey(art))
          covers.push(art)
          if (covers.length >= 4) break
        }
        return { mix, covers }
      })
    const picked = takeReco(madeForYou)
    const heavy = takeReco(reco?.heavyRotation || [])
    const because = (reco?.becauseRows || [])
      .map((row) => {
        // The seed is the row heading; it must not reappear as a card
        // in its own row or any row below.
        if (!isClaimed(row.seed)) claim(row.seed)
        return { ...row, tracks: takeReco(row.tracks) }
      })
      .filter((row) => row.tracks.length > 0)
    const moreLike = takeReco(reco?.moreLikeFavourites || [])
    const gems = takeReco(reco?.hiddenGems || [])
    const continueRow = take(recent, 12)
    // Jump Back In albums claim title + artwork like every other row:
    // an album already shown as a song above is dropped, a poster
    // already on screen swaps to another of the album's covers, and
    // Popular Albums below can never repeat a Jump album.
    const jumpAlbumsRow = jumpAlbums.flatMap((a) => {
      if (isClaimed({ title: a.title, artist: a.artist })) return []
      const covers = [...new Set(
        [a.artwork, ...a.tracks.flatMap((t) => [t.albumArtwork, t.artwork])].filter(Boolean) as string[],
      )]
      const cover = covers.find((c) => !claimedArtwork.has(artworkKey(c)))
      if (covers.length && !cover) return []
      if (cover) claimedArtwork.add(artworkKey(cover))
      claim({ id: `jump-album:${a.key}`, title: a.title, artist: a.artist, duration: 0, artwork: cover || '' })
      return [{ ...a, artwork: cover || '' }]
    })
    const jumpArtistsRow = jumpArtists
    const trendingRow = take(trendingTracks)
    const newRow = take(sortByFreshness(preferFullLength(newReleases.tracks)))
    // Album covers join the same artwork claim as song cards: an album
    // whose poster already appears above (e.g. a generic compilation
    // cover shared with a New Releases card) swaps to another of its
    // own tracks' covers, and is skipped if it has no unique cover —
    // never the same artwork under two different titles on screen.
    const albums = deriveAlbums([...newReleases.tracks, ...trendingTracks])
      .filter((a) => !isClaimed({ title: a.title, artist: a.artist }))
      .flatMap((a) => {
        const covers = [...new Set(
          a.tracks.flatMap((t) => [t.albumArtwork, t.artwork]).filter(Boolean) as string[],
        )]
        const cover = covers.find((c) => !claimedArtwork.has(artworkKey(c)))
        if (!cover) return []
        claimedArtwork.add(artworkKey(cover))
        return [{ ...a, artwork: cover }]
      })
      .slice(0, 12)
    for (const a of albums) {
      claim({ id: `album:${a.key}`, title: a.title, artist: a.artist, duration: 0, artwork: a.artwork })
    }
    // Popular Artists never repeats a Jump Back In artist.
    const jumpArtistNames = new Set(jumpArtistsRow.map((a) => a.name.toLowerCase()))
    const popularArtists = artists
      .filter((a) => !jumpArtistNames.has(a.name.toLowerCase()))
      .slice(0, 12)
    const punjabiRow = take(preferFullLength(punjabi.tracks))
    const romanticRow = take(preferFullLength(romantic.tracks))
    const englishRow = take(english.tracks)
    const likedRow = take(liked)
    // Mood tile backgrounds: one unique artwork per tile, never reused
    // across tiles and never a poster already shown in a song row.
    // Pool is wide (every fetched row + history) so all 8 tiles can
    // get their own image; a tile with no unique artwork left falls
    // back to its distinct gradient tone instead of repeating one.
    const moodKeys = new Set<string>()
    const moodArt = [...punjabi.tracks, ...romantic.tracks, ...newReleases.tracks, ...daily,
       ...trendingTracks, ...english.tracks, ...recent, ...liked]
        .map((t) => t.artwork)
        .filter((art) => {
          const key = artworkKey(art)
          if (!art || !key || claimedArtwork.has(key) || moodKeys.has(key)) return false
          moodKeys.add(key)
          return true
        })
        .slice(0, MOODS.length)
    return {
      quick, picked, heavy, because, moreLike, gems, continueRow, trendingRow,
      newRow, albums, punjabiRow, romanticRow, englishRow, likedRow,
      mixCards, moodArt, jumpAlbumsRow, jumpArtistsRow, popularArtists,
    }
    // english.tracks identity changes only when its fetch settles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hero, collage, quickPicks, madeForYou, reco, recent, trendingTracks,
      newReleases.tracks, punjabi.tracks, romantic.tracks, english.tracks, liked, daily,
      jumpAlbums, jumpArtists, artists])

  const quickQueue = useMemo(() => rows.quick.map((p) => p.track), [rows.quick])
  const hasJumpBack = rows.jumpAlbumsRow.length > 0 || rows.jumpArtistsRow.length > 0
  const [hour] = useState(() => new Date().getHours())
  const greeting = hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const firstName = user?.displayName?.trim().split(/\s+/)[0]
  const heroLine =
    hour < 5
      ? 'Late-night songs, zero distractions — in HD.'
      : hour < 12
        ? 'Start the day with what India is playing — in HD.'
        : hour < 17
          ? 'Trending, romantic, Punjabi and everything in between — in HD.'
          : 'Wind down or turn it up — tonight’s picks are ready in HD.'


  return (
    <PageShell>
      {/* Hero */}
      <div className="relative mx-5 overflow-hidden rounded-[28px] border border-line bg-panel shadow-2xl shadow-black/30 md:mx-8">
        {hero?.artwork && (
          <Artwork
            src={hero.artwork}
            sizes="240px"
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-2xl"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-ink via-ink/80 to-ink/25" />
        <div className="absolute inset-0 bg-gradient-to-t from-ink/70 via-transparent to-transparent" />
        {/* Trending artwork collage, tilted on the right (desktop/tablet). */}
        {collage.length > 1 && (
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 top-1/2 hidden w-[340px] -translate-y-1/2 rotate-6 grid-cols-2 gap-3 opacity-90 xl:grid xl:right-6">
            {collage.map((src, i) => (
              <div
                key={src}
                style={{ transform: `translateY(${i % 2 ? 14 : 0}px) rotate(${i % 2 ? 2 : -2}deg)` }}
                className="aspect-square overflow-hidden rounded-2xl shadow-2xl shadow-black/70 ring-1 ring-cream/15"
              >
                <Artwork src={src} sizes="170px" className="h-full w-full object-cover" />
              </div>
            ))}
          </div>
        )}
        <div className="hero-in relative max-w-2xl px-5 py-7 sm:px-6 sm:py-10 md:px-12 md:py-16 xl:max-w-xl">
          <p className="eyebrow">
            {greeting}
            {firstName ? `, ${firstName}` : ''} · VIBEIFY
          </p>
          <h1
            className="mt-3 font-display text-[36px] font-semibold leading-[1.02] text-cream sm:mt-4 sm:text-[44px] md:text-[72px]"
          >
            Feel the <em className="text-cobalt-bright">music.</em>
          </h1>
          <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-silver">
            Music has a new feeling. {heroLine}
          </p>
          <div className="mt-6 grid grid-cols-2 gap-2.5 sm:mt-7 sm:flex sm:flex-wrap sm:gap-3">
            <button
              className="btn-primary flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold disabled:opacity-50 sm:min-h-[52px] sm:px-7 sm:text-sm"
              disabled={!trendingTracks.length}
              onClick={() => trendingTracks.length && void playQueue(trendingTracks)}
            >
              <Play size={18} className="fill-current" /> Play trending
            </button>
            <button
              className="flex min-h-[50px] items-center justify-center gap-2 rounded-full border border-cream/25 bg-ink/40 px-3 text-[13px] font-bold text-cream transition hover:bg-ink/70 disabled:opacity-50 sm:min-h-[52px] sm:px-7 sm:text-sm"
              disabled={!trendingTracks.length}
              onClick={() =>
                trendingTracks.length &&
                void playQueue(trendingTracks, Math.floor(Math.random() * trendingTracks.length), true)
              }
            >
              <Shuffle size={17} /> Shuffle play
            </button>
            <Link
              to="/vibe"
              className="btn-cobalt col-span-2 flex min-h-[50px] items-center justify-center gap-2.5 rounded-full px-6 text-sm font-bold sm:col-span-1 sm:min-h-[52px] sm:px-7"
            >
              <Sparkles size={17} /> Discover your vibe
            </Link>
          </div>
          {hero ? (
            <button
              onClick={() => void playTrack(hero, trendingTracks)}
              className="group mt-7 flex max-w-full items-center gap-3 rounded-full border border-cream/15 bg-ink/45 py-1.5 pl-1.5 pr-5 text-left transition hover:border-cobalt/60 hover:bg-ink/70"
              aria-label={`Play trending track ${cleanTitle(hero.title)}`}
            >
              <span className="relative h-10 w-10 flex-none overflow-hidden rounded-full">
                <Artwork src={hero.artwork} eager sizes="40px" className="h-full w-full object-cover" />
                <span className="absolute inset-0 grid place-items-center bg-black/40 text-[#f2f0e9] opacity-0 transition group-hover:opacity-100">
                  <Play size={14} className="ml-0.5 fill-current" />
                </span>
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.22em] text-[#8fb0e8]">
                  <Flame size={12} /> Now trending
                </span>
                <span className="block truncate text-[13px] font-semibold text-cream">
                  {cleanTitle(hero.title)} · {creditLine(hero)}
                </span>
              </span>
            </button>
          ) : trending.error ? (
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <p role="alert" className="text-[13px] font-medium text-silver">
                Could not load trending songs.
              </p>
              <button
                onClick={trending.retry}
                className="flex min-h-[44px] items-center gap-2 rounded-full border border-cream/25 bg-ink/40 px-5 text-[13px] font-bold text-cream transition hover:bg-ink/70"
              >
                <RotateCcw size={15} /> Try again
              </button>
            </div>
          ) : trending.loading ? (
            <div className="skeleton mt-7 h-[52px] w-72 max-w-full rounded-full" aria-hidden="true" />
          ) : (
            <p className="mt-7 text-[13px] font-medium text-silver">
              No trending songs right now — explore a mood instead.
            </p>
          )}
        </div>
      </div>

      {/* Quick Picks */}
      {(rows.quick.length > 0 || trending.loading) && (
        <Reveal>
          <Section
            eyebrow="Jump right in"
            title="Quick Picks"
            subtitle={recent.length || liked.length ? 'Your recent, liked and trending — one tap away' : 'Trending right now, one tap away'}
            to="/collection/trending"
          >
            {rows.quick.length ? (
              <div className="stagger grid grid-cols-2 gap-2.5 px-5 sm:gap-3 md:px-8 lg:grid-cols-4">
                {rows.quick.map(({ track, tag }) => (
                  <QuickPickTile
                    key={`${tag}-${track.id}`}
                    track={track}
                    queue={quickQueue}
                    tag={tag}
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 px-5 sm:gap-3 md:px-8 lg:grid-cols-4" aria-hidden="true">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="skeleton h-[78px] rounded-2xl sm:h-[84px]" />
                ))}
              </div>
            )}
          </Section>
        </Reveal>
      )}

      {personalizedOn && reco && !reco.personalized && !tasteArtists.length && !tasteDismissed && (
        <TastePicker />
      )}

      {/* Made For You — Spotify-style personalized mixes, right up top */}
      {(recoLoading || reco) && (
        <Reveal>
          <Section eyebrow="Made for you" title="Your Mixes" subtitle={reco?.personalized ? 'Daily Mix, Discover Weekly and more — tuned to your taste' : 'Like and play songs and these mixes become personal'} to="/explore">
            {recoLoading && !reco ? (
              <CardSkeletons />
            ) : (
              <RowScroller>
                {rows.mixCards.map(({ mix, covers }) => (
                  <MixCard key={mix.id} mix={mix} covers={covers} />
                ))}
              </RowScroller>
            )}
          </Section>
        </Reveal>
      )}

      <Deferred minHeight={1200}>
      <RecoSection
        eyebrow="For you"
        title="Picked for You"
        subtitle={
          reco?.personalized
            ? reco.topArtistName
              ? `Tuned to your taste — ${reco.topArtistName} and beyond`
              : 'Tuned to your taste'
            : 'A smart mix from the charts — like songs to personalize it'
        }
        items={rows.picked}
        loading={recoLoading}
        to="/explore"
      />

      {rows.heavy.length >= 4 && (
        <RecoSection
          eyebrow="Your heavy rotation"
          title="On Heavy Rotation"
          subtitle="The songs you keep coming back to"
          items={rows.heavy}
          loading={false}
          to="/library"
        />
      )}

      {rows.because.map((row) => (
        <RecoSection
          key={row.seed.id}
          eyebrow="Because you listened to"
          title={cleanTitle(row.seed.title)}
          subtitle={`More in the feeling of ${creditLine(row.seed)}`}
          items={row.tracks}
          loading={false}
          to={`/track/${row.seed.id}`}
        />
      ))}


      <RecoSection
        eyebrow="Discover"
        title="More Like Your Favourites"
        subtitle="Similar voices and fresh finds, picked for you"
        items={rows.moreLike}
        loading={false}
        to="/explore"
      />

      {rows.gems.length >= 4 && (
        <RecoSection
          eyebrow="Hidden gems"
          title="Hidden Gems"
          subtitle="Lesser-known picks near your taste — not the chart toppers"
          items={rows.gems}
          loading={false}
          to="/explore"
        />
      )}

      </Deferred>

      {/* Advertisement (admin ads toggle; hidden when off) */}
      <div className="px-5 md:px-8">
        <AdSlot placement="home" className="mt-8" />
      </div>

      <Deferred>
      {/* Continue Listening */}
      {rows.continueRow.length > 0 && (
        <Reveal>
          <Section eyebrow="Pick up where you left off" title="Continue Listening" subtitle="Your recently played tracks" to="/library">
            <RowScroller>
              {rows.continueRow.map((t) => (
                <ContinueCard key={t.id} track={t} queue={rows.continueRow} />
              ))}
            </RowScroller>
          </Section>
        </Reveal>
      )}

      </Deferred>
      <Deferred>
      {hasJumpBack && (
        <Reveal>
          <Section
            eyebrow="From your history"
            title="Jump Back In"
            subtitle="Albums and artists you keep coming back to"
            to="/library"
          >
            <div>
              {rows.jumpAlbumsRow.length > 0 && (
                <>
                  <p className="flex items-center gap-1.5 px-5 text-[11px] font-bold uppercase tracking-[0.18em] text-fog md:px-8">
                    <RotateCcw size={12} className="text-cobalt-bright" /> Albums
                  </p>
                  <div className="mt-3">
                    <RowScroller>
                      {rows.jumpAlbumsRow.map((a) => (
                        <AlbumCard key={a.key} album={a} />
                      ))}
                    </RowScroller>
                  </div>
                </>
              )}
              {rows.jumpArtistsRow.length > 0 && (
                <>
                  <p className="mt-6 flex items-center gap-1.5 px-5 text-[11px] font-bold uppercase tracking-[0.18em] text-fog md:px-8">
                    <RotateCcw size={12} className="text-cobalt-bright" /> Artists
                  </p>
                  <div className="mt-3">
                    <RowScroller>
                      {rows.jumpArtistsRow.map((a) => (
                        <ArtistCard key={a.name} artist={a} />
                      ))}
                    </RowScroller>
                  </div>
                </>
              )}
            </div>
          </Section>
        </Reveal>
      )}

      </Deferred>
      <Deferred>
      {/* Trending hides entirely when its fetch fails or dedupe leaves
          it empty — a big "No trending songs" error block under a
          major heading (next to a working See all) makes the service
          look broken. The hero above already carries the retry. */}
      {(trending.loading || rows.trendingRow.length > 0) && (
        <Reveal>
          <Section eyebrow="Charts" title="Trending Music" subtitle="What India is playing right now" to="/collection/trending">
            {trending.loading && !rows.trendingRow.length ? (
              <CardSkeletons />
            ) : (
              <RowScroller>
                {rows.trendingRow.map((t) => (
                  <TrackCard key={t.id} track={t} queue={rows.trendingRow} />
                ))}
              </RowScroller>
            )}
          </Section>
        </Reveal>
      )}

      </Deferred>
      <Deferred>
      <Reveal>
        <Section eyebrow="Discover your vibe" title="Featured Moods" subtitle="Pick a feeling, we will handle the rest" to="/vibe">
          <div className="stagger grid grid-cols-2 gap-3 px-5 md:grid-cols-4 md:px-8">
            {MOODS.map((m, i) => (
              <MoodTile key={m.slug} slug={m.slug} tone={m.tone} artwork={rows.moodArt[i]} />
            ))}
          </div>
        </Section>
      </Reveal>

      </Deferred>
      <Deferred>
      <TrackSection
        eyebrow="Fresh"
        title="New Releases"
        subtitle="Fresh from the studio"
        slug="new-releases"
        tracks={rows.newRow}
        loading={newReleases.loading}
        error={newReleases.error}
        retry={newReleases.retry}
      />

      </Deferred>
      <Deferred>
      {(rows.albums.length > 0 || trending.loading) && (
        <Reveal>
          <Section eyebrow="Collections" title="Popular Albums" subtitle="Albums everyone has on repeat" to="/explore">
            {rows.albums.length ? (
              <RowScroller>
                {rows.albums.map((a) => (
                  <AlbumCard key={a.key} album={a} />
                ))}
              </RowScroller>
            ) : (
              <CardSkeletons />
            )}
          </Section>
        </Reveal>
      )}

      </Deferred>
      <Deferred>
      {(rows.popularArtists.length > 0 || trending.loading) && (
        <Reveal>
          <Section eyebrow="Voices" title="Popular Artists" subtitle="The voices behind the hits" to="/explore">
            {rows.popularArtists.length ? (
              <RowScroller>
                {rows.popularArtists.map((a) => (
                  <ArtistCard key={a.name} artist={a} />
                ))}
              </RowScroller>
            ) : (
              <CardSkeletons />
            )}
          </Section>
        </Reveal>
      )}

      </Deferred>
      <Deferred>
      <Reveal>
        <Section eyebrow="Collections" title="Popular Playlists" subtitle="Curated collections everyone keeps on repeat" to="/explore">
          <div className="stagger grid grid-cols-2 gap-3 px-5 md:grid-cols-4 md:px-8">
            {['trending', 'romantic', 'party', 'workout'].map((slug) => (
              <MoodCard key={slug} slug={slug} title={COLLECTIONS[slug].title} blurb={COLLECTIONS[slug].blurb} />
            ))}
          </div>
        </Section>
      </Reveal>

      </Deferred>
      <Deferred>
      <Reveal>
        <Section eyebrow="Browse" title="Language & Genre" subtitle="Bollywood to Bhojpuri, indie to instrumental" to="/explore">
          <div className="stagger grid grid-cols-2 gap-3 px-5 md:grid-cols-3 md:px-8">
            {['bollywood', 'punjabi', 'bhojpuri', 'english', 'indie', 'instrumental'].map((slug) => (
              <MoodCard key={slug} slug={slug} title={COLLECTIONS[slug].title} blurb={COLLECTIONS[slug].blurb} />
            ))}
          </div>
        </Section>
      </Reveal>

      </Deferred>
      <Deferred>
      <TrackSection eyebrow="Genres" title="Punjabi Hits" subtitle="Punjabi to the world" slug="punjabi" tracks={rows.punjabiRow} loading={punjabi.loading} error={punjabi.error} retry={punjabi.retry} />
      <TrackSection eyebrow="Genres" title="Romantic Vibes" subtitle="For the heart" slug="romantic" tracks={rows.romanticRow} loading={romantic.loading} error={romantic.error} retry={romantic.retry} />
      <TrackSection eyebrow="Global" title="English Hits" subtitle="Global chart energy" slug="english" tracks={rows.englishRow} loading={english.loading} error={english.error} retry={english.retry} />


      </Deferred>
      <Deferred>
      {rows.likedRow.length > 0 && (
        <Reveal>
          <Section eyebrow="Your collection" title="Liked Songs" subtitle="Every song you have hearted" to="/library">
            <RowScroller>
              {rows.likedRow.map((t) => (
                <TrackCard key={t.id} track={t} queue={rows.likedRow} />
              ))}
            </RowScroller>
          </Section>
        </Reveal>
      )}

      </Deferred>
      <Deferred>
      <Reveal>
        <InviteCard />
      </Reveal>

      </Deferred>
      <p className="mt-12 flex items-center justify-center gap-2 px-5 text-center text-[12px] uppercase tracking-[0.24em] text-fog">
        <Heart size={13} className="fill-current text-cobalt-bright" /> VIBEIFY · Feel the music
      </p>
    </PageShell>
  )
}
