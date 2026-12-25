import { Check, Clock, Flame, Mic, Play, Plus, Search as SearchIcon, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlbumCard, ArtistCard, MoodCard } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { ArtistAvatar } from '../components/common/ArtistAvatar'
import { EmptyState, ErrorState, PageShell } from '../components/common/ui'
import { useRecommendations } from '../hooks/useRecommendations'
import { COLLECTIONS, isAbortError, searchRich, searchTracks } from '../services/api/saavn'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import type { Track } from '../types'
import { cleanTitle, dedupe, deriveAlbums, deriveArtists, rankTracks, searchFallbackQueries } from '../utils/format'

type Tab = 'songs' | 'albums' | 'artists'

interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}
const speechCtor = (): (new () => SpeechRecognitionLike) | null => {
  const w = window as unknown as Record<string, unknown>
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as
    | (new () => SpeechRecognitionLike)
    | null
}

/** Curated trending searches — refreshed with the charts, no fake counts. */
const TRENDING_SEARCHES = [
  'Arijit Singh', 'Punjabi hits', 'Romantic Bollywood', 'AP Dhillon',
  'Atif Aslam', 'New Bollywood songs', 'Shreya Ghoshal', 'Party hits',
]

export default function SearchPage() {
  // Deep-linkable search (#/search?q=arijit+singh) for shared/SEO links.
  const [searchParams] = useSearchParams()
  const initialQuery = (searchParams.get('q') || '').slice(0, 120)
  const [input, setInput] = useState(initialQuery)
  const [query, setQuery] = useState(initialQuery)
  const [tab, setTab] = useState<Tab>('songs')
  const [tracks, setTracks] = useState<Track[]>([])
  // Query whose request has fully settled; empty state may only show for it,
  // never in the gap between query changing and the effect starting.
  // Loading/error are derived from this tag — no setState-in-effect.
  const [settledQuery, setSettledQuery] = useState('')
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null)
  // Set when typo/filler fallback queries rescued a thin search.
  const [corrected, setCorrected] = useState<{ key: string; used: string } | null>(null)
  const [nonce, setNonce] = useState(0)
  const searchKey = `${query}:${nonce}`
  const error = errorState?.key === searchKey ? errorState.message : null
  const loading = !!query && settledQuery !== searchKey
  const history = useLibrary((s) => s.searchHistory)
  const followedArtists = useLibrary((s) => s.followedArtists)
  const toggleFollow = useLibrary((s) => s.toggleFollow)
  const playQueue = usePlayer((s) => s.playQueue)
  const toast = useUi((s) => s.toast)
  const pushSearch = useLibrary((s) => s.pushSearch)
  const clearHistory = useLibrary((s) => s.clearSearchHistory)
  const removeSearch = useLibrary((s) => s.removeSearch)
  const { bundle: reco, loading: recoLoading } = useRecommendations()
  const seq = useRef(0)
  const [listening, setListening] = useState(false)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const voiceSupported = typeof window !== 'undefined' && !!speechCtor()
  const startVoice = () => {
    const Ctor = speechCtor()
    if (!Ctor) return
    try {
      const rec = new Ctor()
      recognitionRef.current = rec
      rec.lang = 'en-IN'
      rec.interimResults = false
      rec.maxAlternatives = 1
      rec.onresult = (e) => {
        const text = e.results?.[0]?.[0]?.transcript?.trim()
        if (text) submit(text.slice(0, 120))
      }
      rec.onend = () => setListening(false)
      rec.onerror = () => {
        setListening(false)
        toast('Voice search did not catch that')
      }
      setListening(true)
      rec.start()
    } catch {
      setListening(false)
      toast('Voice search is not available here')
    }
  }

  // Debounced instant search
  useEffect(() => {
    const t = setTimeout(() => setQuery(input.trim()), 380)
    return () => clearTimeout(t)
  }, [input])

  useEffect(() => {
    if (!query) return
    const mySeq = ++seq.current
    const ctrl = new AbortController()
    const key = `${query}:${nonce}`
    searchRich(query, 18, ctrl.signal)
      .then(async (t) => {
        // Typo tolerance: a near-empty result set retries conservative
        // variants (filler stripped, stretched letters collapsed, shorter
        // query) and merges whatever they find. Only on thin results, so
        // normal searches cost no extra API calls.
        let results = t
        let usedVariant = ''
        if (t.length < 4 && !ctrl.signal.aborted) {
          for (const variant of searchFallbackQueries(query)) {
            if (ctrl.signal.aborted || seq.current !== mySeq) break
            try {
              const extra = await searchTracks(variant, ctrl.signal)
              if (extra.length) {
                const merged = rankTracks(dedupe([...t, ...extra]), variant)
                if (merged.length > results.length) {
                  results = merged
                  usedVariant = variant
                }
                if (results.length >= 8) break
              }
            } catch {
              /* variant failed — try the next one */
            }
          }
        }
        if (seq.current === mySeq && !ctrl.signal.aborted) {
          setTracks(results)
          setCorrected(usedVariant ? { key, used: usedVariant } : null)
          setErrorState(null)
          setSettledQuery(key)
        }
      })
      .catch((e) => {
        // Aborts (typing/navigation/timeout-retry internals) must never
        // surface as "Search failed"; searchTracks already auto-retries.
        if (seq.current === mySeq && !ctrl.signal.aborted && !isAbortError(e)) {
          // Generic only — raw errors can carry URLs/internal details.
          setErrorState({
            key,
            message: 'Search failed. Check your connection and try again.',
          })
          setSettledQuery(key)
        }
      })
    return () => ctrl.abort()
  }, [query, nonce])

  const albums = useMemo(() => deriveAlbums(tracks), [tracks])
  const artists = useMemo(() => deriveArtists(tracks), [tracks])
  // Full artist names only — never title word fragments ("Tu", "Mil"…).
  const suggestions = useMemo(() => {
    if (!query || settledQuery !== `${query}:${nonce}`) return []
    const counts = new Map<string, number>()
    for (const t of tracks) {
      for (const part of t.artist.split(',').map((p) => p.trim()).filter(Boolean)) {
        if (part.toLowerCase() === query.toLowerCase()) continue
        counts.set(part, (counts.get(part) || 0) + 1)
      }
    }
    return [...counts.entries()]
      .filter(([name, n]) => name.includes(' ') || n >= 3)
      .sort((a, b) => {
        const qa = a[0].toLowerCase().includes(query.toLowerCase()) ? 1 : 0
        const qb = b[0].toLowerCase().includes(query.toLowerCase()) ? 1 : 0
        return qb - qa || b[1] - a[1]
      })
      .slice(0, 5)
      .map(([name]) => name)
  }, [tracks, query, settledQuery, nonce])

  const searching = !!query && (loading || settledQuery !== `${query}:${nonce}`)

  // Top Artist card when the query actually matches an artist credit
  // (e.g. "arijit" -> Arijit Singh), not for song-title searches.
  const topArtist = useMemo(() => {
    if (!query || searching || error || !tracks.length) return null
    const q = query.toLowerCase().trim()
    const words = q.split(/\s+/).filter(Boolean)
    const matches = artists.filter((a) => {
      const name = a.name.toLowerCase()
      return (
        name === q ||
        name.startsWith(q) ||
        name.includes(q) ||
        words.every((w) => name.split(/\s+/).some((part) => part.startsWith(w)))
      )
    })
    if (!matches.length) return null
    return matches.sort((a, b) => {
      const exact = (n: string) => (n.toLowerCase() === q ? 1 : 0)
      return exact(b.name) - exact(a.name) || b.tracks.length - a.tracks.length
    })[0]
  }, [artists, query, searching, error, tracks.length])

  const submit = (value: string) => {
    setInput(value)
    setQuery(value.trim())
    if (value.trim()) pushSearch(value)
  }

  return (
    <PageShell>
      <div className="px-5 pt-2 md:px-8">
        <p className="eyebrow">Search</p>
        <h1 className="mt-3 font-display text-[36px] font-semibold leading-[1.05] sm:text-[40px] text-cream md:text-[56px]">
          What are you <em className="text-cobalt-bright">feeling?</em>
        </h1>

        <form
          className="sticky top-2 z-30 mt-6 flex max-w-2xl items-center gap-2 rounded-full border border-line bg-panel/95 px-4 py-1.5 shadow-lg shadow-black/40 transition focus-within:border-cobalt-bright sm:mt-7 sm:gap-3 sm:px-5"
          onSubmit={(e) => {
            e.preventDefault()
            submit(input)
          }}
        >
          <SearchIcon size={20} className="flex-none text-fog" />
          <input
            id="vibeify-search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Songs, artists, albums…"
            className="min-h-[48px] min-w-0 flex-1 bg-transparent text-[16px] text-cream outline-none placeholder:text-fog/70"
            aria-label="Search music"
            autoComplete="off"
            maxLength={120}
            enterKeyHint="search"
          />
          {voiceSupported && (
            <button
              type="button"
              className={`icon-btn h-11 w-11 flex-none ${listening ? 'animate-pulse text-cobalt-bright' : ''}`}
              aria-label={listening ? 'Listening… tap to stop' : 'Voice search'}
              title={listening ? 'Listening…' : 'Voice search'}
              onClick={() => (listening ? recognitionRef.current?.stop() : startVoice())}
            >
              <Mic size={19} />
            </button>
          )}
          {input && (
            <button
              type="button"
              className="icon-btn h-11 w-11 flex-none"
              aria-label="Clear search" title="Clear search"
              onClick={() => submit('')}
            >
              <X size={18} />
            </button>
          )}
        </form>

        {suggestions.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                onClick={() => submit(s)}
                className="chip flex min-h-[44px] max-w-full items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 text-[13px] font-semibold text-silver transition hover:border-cobalt-bright hover:text-cream"
              >
                <ArtistAvatar name={s} className="h-8 w-8 flex-none" />
                <span className="truncate">{s}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!query && (
        <div className="px-5 md:px-8">
          {history.length > 0 && (
            <div className="mt-9">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-[24px] font-semibold text-cream">Recent searches</h2>
                <button
                  onClick={clearHistory}
                  className="flex min-h-[44px] items-center gap-1.5 text-[13px] font-semibold text-fog transition hover:text-cream"
                >
                  <Trash2 size={15} /> Clear history
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {history.map((h) => (
                  <span
                    key={h}
                    className="chip flex min-h-[44px] max-w-full items-center gap-1 rounded-full pl-4 pr-1.5 text-[13px] font-semibold text-cream transition hover:border-cobalt-bright"
                  >
                    <button onClick={() => submit(h)} className="flex min-w-0 items-center gap-2 py-2" aria-label={`Search ${h}`}>
                      <Clock size={14} className="flex-none text-fog" /> <span className="truncate">{h}</span>
                    </button>
                    <button
                      onClick={() => removeSearch(h)}
                      className="icon-btn h-11 w-11 flex-none"
                      aria-label={`Remove ${h} from recent searches`}
                      title="Remove"
                    >
                      <X size={13} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="mt-10">
            <div className="flex items-center gap-2">
              <Flame size={18} className="text-cobalt-bright" />
              <h2 className="font-display text-[24px] font-semibold text-cream">Trending searches</h2>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {TRENDING_SEARCHES.filter(
                (q) => !history.some((h) => h.toLowerCase() === q.toLowerCase()),
              ).map((q) => (
                <button
                  key={q}
                  onClick={() => submit(q)}
                  className="chip flex min-h-[44px] max-w-full items-center gap-2 rounded-full px-4 text-[13px] font-semibold text-silver transition hover:border-cobalt-bright hover:text-cream"
                >
                  <Flame size={13} className="flex-none text-cobalt-bright" />
                  <span className="truncate">{q}</span>
                </button>
              ))}
            </div>
          </div>
          {(recoLoading || (reco && reco.madeForYou.length > 0)) && (
            <div className="mt-10">
              <h2 className="font-display text-[24px] font-semibold text-cream">Recommended for you</h2>
              <p className="mt-1 text-[13px] text-fog">
                {reco?.personalized
                  ? 'Based on your likes, recent plays and favourite artists'
                  : 'A smart mix from the charts — like songs to personalize it'}
              </p>
              <div className="-mx-3 mt-4 sm:mx-0">
                {recoLoading && !reco ? (
                  <div className="space-y-2" aria-hidden="true">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="skeleton h-16 rounded-xl" />
                    ))}
                  </div>
                ) : (
                  reco?.madeForYou
                    .slice(0, 8)
                    .map((r, i) => (
                      <TrackRow
                        key={r.track.id}
                        track={r.track}
                        queue={reco.madeForYou.map((x) => x.track)}
                        index={i}
                        reason={r.reason}
                      />
                    ))
                )}
              </div>
            </div>
          )}
          <h2 className="mt-10 font-display text-[24px] font-semibold text-cream">Browse moods</h2>
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {['romantic', 'party', 'punjabi', 'bollywood', 'chill', 'workout', 'sad', 'indie'].map((slug) => (
              <MoodCard key={slug} slug={slug} title={COLLECTIONS[slug].title} blurb={COLLECTIONS[slug].blurb} />
            ))}
          </div>
        </div>
      )}

      {query && (
        <div className="mt-8">
          <div
            className="flex gap-2 px-5 md:px-8"
            role="tablist"
            aria-label="Search results"
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
              const order: Tab[] = ['songs', 'albums', 'artists']
              const i = order.indexOf(tab)
              const next = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length]
              setTab(next)
              document.getElementById(`search-tab-${next}`)?.focus()
            }}
          >
            {(['songs', 'albums', 'artists'] as Tab[]).map((t) => {
              const count = t === 'songs' ? tracks.length : t === 'albums' ? albums.length : artists.length
              return (
                <button
                  key={t}
                  id={`search-tab-${t}`}
                  role="tab"
                  aria-selected={tab === t}
                  tabIndex={tab === t ? 0 : -1}
                  onClick={() => setTab(t)}
                  className={`flex min-h-[44px] flex-1 items-center justify-center rounded-full px-2 text-sm font-bold capitalize transition sm:flex-none sm:px-5 ${
                    tab === t
                      ? 'bg-cream text-ink'
                      : 'border border-line bg-panel text-fog hover:text-cream'
                  }`}
                >
                  {t}
                  {!searching && count > 0 && (
                    <span className={`ml-1.5 text-[11px] font-bold ${tab === t ? 'text-ink/60' : 'text-fog'}`}>
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          <p className="mt-4 px-5 text-sm text-fog md:px-8" aria-live="polite">
            {searching
              ? `Searching for “${query}”…`
              : corrected?.key === searchKey
                ? `Few matches for “${query}” — showing results for “${corrected.used}” too (${tracks.length} songs)`
                : `Results for “${query}” — ${tracks.length} songs`}
          </p>

          {/* Keep previous results visible (dimmed) while typing — no flicker. */}
          <div className={`mt-4 px-2 transition-opacity duration-300 md:px-5 ${searching && tracks.length ? 'pointer-events-none opacity-45' : ''}`}>
            {searching && !tracks.length ? (
              <div className="space-y-2 px-3">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="skeleton h-16 rounded-xl" />
                ))}
              </div>
            ) : error ? (
              <ErrorState message={error} onRetry={() => setNonce((n) => n + 1)} />
            ) : !tracks.length ? (
              <EmptyState title="No results found" hint="Check the spelling or try another search." actionLabel="Explore trending" actionTo="/explore" />
            ) : tab === 'songs' ? (
              <>
                {topArtist && (
                  <div className="mx-3 mb-5 flex flex-wrap items-center gap-4 rounded-[24px] border border-line bg-[linear-gradient(140deg,rgba(52,84,161,0.35),#20211f_70%)] p-4 sm:gap-5 sm:p-5 md:p-6">
                    <Link to={`/artist/${encodeURIComponent(topArtist.name)}`} aria-label={topArtist.name}>
                      <ArtistAvatar name={topArtist.name} className="h-20 w-20 shadow-2xl shadow-black/60 ring-4 ring-ink/40 sm:h-24 sm:w-24 md:h-32 md:w-32" />
                    </Link>
                    <div className="min-w-0 flex-1">
                      <p className="eyebrow">Top artist</p>
                      <Link
                        to={`/artist/${encodeURIComponent(topArtist.name)}`}
                        className="mt-1.5 block truncate font-display text-[26px] font-semibold leading-none text-cream hover:underline sm:text-[30px] md:text-[40px]"
                      >
                        {topArtist.name}
                      </Link>
                      <p className="mt-2 truncate text-[13px] text-silver">
                        Artist · {topArtist.tracks.length} songs
                        {topArtist.tracks[0] && ` · ${cleanTitle(topArtist.tracks[0].title)}`}
                      </p>
                      <div className="mt-4 flex gap-2.5 max-sm:-ml-[96px] max-sm:w-[calc(100%+96px)] sm:flex-wrap">
                        <button
                          className="btn-primary flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-bold sm:flex-none sm:px-6"
                          onClick={() => void playQueue(topArtist.tracks.map((t) => ({ ...t, primaryArtist: topArtist.name })))}
                        >
                          <Play size={16} className="fill-current" /> Play
                        </button>
                        <button
                          className={`flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-bold transition sm:flex-none sm:px-6 ${
                            followedArtists.includes(topArtist.name)
                              ? 'bg-cobalt text-cream'
                              : 'border border-cream/25 bg-ink/40 text-cream hover:bg-ink/70'
                          }`}
                          aria-pressed={followedArtists.includes(topArtist.name)}
                          onClick={() =>
                            toast(
                              toggleFollow(topArtist.name)
                                ? `Following ${topArtist.name}`
                                : `Unfollowed ${topArtist.name}`,
                            )
                          }
                        >
                          {followedArtists.includes(topArtist.name) ? <Check size={16} /> : <Plus size={16} />}
                          {followedArtists.includes(topArtist.name) ? 'Following' : 'Follow'}
                        </button>
                        <Link
                          to={`/artist/${encodeURIComponent(topArtist.name)}`}
                          className="btn-glass hidden min-h-[46px] items-center rounded-full px-6 text-sm font-bold text-cream transition hover:border-cobalt-bright sm:flex"
                        >
                          View artist
                        </Link>
                      </div>
                    </div>
                  </div>
                )}
                {tracks.map((t, i) => (
                  <TrackRow key={t.id} track={t} queue={tracks} index={i} />
                ))}
              </>
            ) : tab === 'albums' ? (
              albums.length ? (
                <div className="grid grid-cols-2 gap-4 px-3 [&>*]:w-full sm:flex sm:flex-wrap sm:[&>*]:w-[160px] md:[&>*]:w-[190px]">
                  {albums.map((a) => (
                    <AlbumCard key={a.key} album={a} />
                  ))}
                </div>
              ) : (
                <EmptyState title="No albums found" hint="Try the Songs tab, or search the album name directly." />
              )
            ) : artists.length ? (
              <div className="grid grid-cols-2 gap-4 px-3 [&>*]:w-full sm:flex sm:flex-wrap sm:[&>*]:w-[160px] md:[&>*]:w-[190px]">
                {artists.map((a) => (
                  <ArtistCard key={a.name} artist={a} />
                ))}
              </div>
            ) : (
              <EmptyState title="No artists found" hint="Try the Songs tab, or check the spelling." />
            )}
          </div>
        </div>
      )}
    </PageShell>
  )
}
