import {
  Check, Copy, Crown, Headphones, ListMusic, Loader2, LogOut, PartyPopper,
  Play, Plus, Search, Share2, ThumbsUp, Trash2, Users, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Artwork } from '../components/common/Artwork'
import { EmptyState, PageShell } from '../components/common/ui'
import { searchTracks } from '../services/api/saavn'
import {
  normalizePartyCode, partyMyId, partyShareUrl, sortedPartyItems, useParty,
} from '../services/party'
import { useAuth } from '../store/auth'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import type { Track } from '../types'
import { cleanTitle, creditLine, fmtTime } from '../utils/format'

export default function Party() {
  const params = useParams()
  const navigate = useNavigate()
  const user = useAuth((s) => s.user)
  const myName = user?.displayName?.trim() || 'Guest'
  const code = useParty((s) => s.code)
  const role = useParty((s) => s.role)
  const sync = useParty((s) => s.sync)
  const hostName = useParty((s) => s.hostName)
  const items = useParty((s) => s.items)
  const nowPlaying = useParty((s) => s.nowPlaying)
  const listenAlong = useParty((s) => s.listenAlong)
  const queueLive = useParty((s) => s.queueLive)
  const error = useParty((s) => s.error)
  const createParty = useParty((s) => s.createParty)
  const joinParty = useParty((s) => s.joinParty)
  const leaveParty = useParty((s) => s.leaveParty)
  const endParty = useParty((s) => s.endParty)
  const addTrack = useParty((s) => s.addTrack)
  const toggleVote = useParty((s) => s.toggleVote)
  const removeItem = useParty((s) => s.removeItem)
  const playPartyQueue = useParty((s) => s.playPartyQueue)
  const setListenAlong = useParty((s) => s.setListenAlong)
  const currentId = usePlayer((s) => s.current?.id)
  const toast = useUi((s) => s.toast)

  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [joinInput, setJoinInput] = useState('')
  const [query, setQuery] = useState('')
  const [searchState, setSearchState] = useState<{ q: string; tracks: Track[]; error: string | null }>({
    q: '', tracks: [], error: null,
  })
  const trimmedQuery = query.trim()
  const searching = trimmedQuery.length >= 2 && searchState.q !== trimmedQuery
  const results = searching ? [] : searchState.tracks
  const searchError = searching ? null : searchState.error
  const searchSeq = useRef(0)
  const routeCode = normalizePartyCode(params.code || '')

  // Deep link /party/CODE joins automatically.
  useEffect(() => {
    if ((routeCode.length === 8 || routeCode.length === 6) && code !== routeCode) {
      void joinParty(routeCode, myName)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeCode])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    const seq = ++searchSeq.current
    const t = setTimeout(() => {
      searchTracks(q)
        .then((tracks) => {
          if (searchSeq.current !== seq) return
          setSearchState({ q, tracks: tracks.slice(0, 10), error: null })
        })
        .catch(() => {
          if (searchSeq.current !== seq) return
          setSearchState({ q, tracks: [], error: 'Search failed. Check your connection and try again.' })
        })
    }, 350)
    return () => clearTimeout(t)
  }, [query])

  const sorted = useMemo(() => sortedPartyItems(items), [items])
  const totalVotes = items.reduce((n, i) => n + i.voters.length, 0)

  const start = async () => {
    setBusy(true)
    try {
      const created = await createParty(myName === 'Guest' ? 'Host' : myName)
      if (created) navigate(`/party/${created}`, { replace: true })
    } finally { setBusy(false) }
  }

  const share = async () => {
    if (!code) return
    const url = partyShareUrl(code)
    const text = `Join my VIBEIFY party ${code} — add songs and vote for what plays next`
    try {
      if (navigator.share) {
        await navigator.share({ title: 'VIBEIFY Party', text, url })
        return
      }
      throw new Error('no-share')
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      try {
        await navigator.clipboard.writeText(`${text}\n${url}`)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
        toast('Party link copied')
      } catch {
        toast(`Party code: ${code}`)
      }
    }
  }

  if (!code || sync === 'idle') {
    return (
      <PageShell>
        <div className="mx-5 overflow-hidden rounded-[28px] border border-line bg-gradient-to-br from-[#54401f]/70 via-panel to-panel px-5 py-10 text-center shadow-2xl shadow-black/40 md:mx-8 md:py-14">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/40">
            <PartyPopper size={28} />
          </span>
          <p className="eyebrow mt-6">Party Mode · Live Queue</p>
          <h1 className="mx-auto mt-3 max-w-xl font-display text-[34px] font-semibold leading-tight text-cream sm:text-[44px]">
            One queue. Everyone adds.
          </h1>
          <p className="mx-auto mt-3 max-w-lg text-[14px] leading-relaxed text-fog">
            Start a party, share the link, and let friends add songs and vote.
            The most loved tracks play first — new songs join the live queue automatically.
          </p>
          {error && (
            <p role="alert" className="mx-auto mt-5 max-w-lg rounded-2xl border border-amber-300/30 bg-amber-400/10 px-4 py-3 text-[13px] leading-relaxed text-amber-100">
              {error}
            </p>
          )}
          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button
              onClick={() => void start()}
              disabled={busy}
              className="btn-primary flex min-h-[52px] items-center gap-2 rounded-full px-7 text-sm font-bold disabled:opacity-60"
            >
              {busy ? <Loader2 size={17} className="animate-spin" /> : <Users size={17} />}
              Start a party
            </button>
            <form
              className="flex max-w-full flex-wrap items-center justify-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const c = normalizePartyCode(joinInput)
                if ((c.length === 8 || c.length === 6)) navigate(`/party/${c}`)
                else toast('Enter the 8-character party code')
              }}
            >
              <label className="sr-only" htmlFor="party-code-input">Party code</label>
              <input
                id="party-code-input"
                value={joinInput}
                onChange={(e) => setJoinInput(normalizePartyCode(e.target.value))}
                placeholder="CODE"
                autoCapitalize="characters"
                autoComplete="off"
                className="h-[52px] w-40 rounded-full border border-line bg-ink/70 px-4 text-center text-[15px] font-bold uppercase tracking-[0.28em] text-cream outline-none transition placeholder:text-fog/60 focus:border-cobalt-bright"
              />
              <button type="submit" className="btn-glass flex min-h-[52px] items-center rounded-full px-5 text-sm font-bold">
                Join party
              </button>
            </form>
          </div>
          <p className="mt-6 text-[12px] text-fog">
            Sign in to join a live party. The host controls playback.
          </p>
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell>
      <div className="mx-5 overflow-hidden rounded-[28px] border border-line bg-gradient-to-br from-[#54401f]/60 via-panel to-panel shadow-2xl shadow-black/40 md:mx-8">
        <div className="px-5 py-6 sm:px-7 sm:py-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-amber-300">
                <PartyPopper size={14} /> Party Mode
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] tracking-[0.14em] ${sync === 'live' ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-400/15 text-amber-200'}`}>
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                  {sync === 'connecting' ? 'Connecting' : sync === 'live' ? 'Live sync' : 'Local party'}
                </span>
              </p>
              <h1 className="mt-2 font-display text-[32px] font-semibold leading-none text-cream sm:text-[42px]">
                Party <span className="tracking-[0.12em] text-amber-200">{code}</span>
              </h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-fog">
                <span className="inline-flex items-center gap-1.5"><Crown size={13} className="text-amber-300" /> Hosted by {hostName || 'Host'}</span>
                <span>{items.length} {items.length === 1 ? 'song' : 'songs'} · {totalVotes} votes</span>
                <span>{role === 'host' ? 'You are the host' : 'You are a guest'}</span>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => void share()} className="btn-primary flex min-h-[48px] items-center gap-2 rounded-full px-5 text-[13px] font-bold">
                {copied ? <Check size={16} /> : <Share2 size={16} />}
                {copied ? 'Link copied' : 'Invite friends'}
              </button>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(code)
                    toast('Party code copied')
                  } catch { toast(`Party code: ${code}`) }
                }}
                className="btn-glass flex min-h-[48px] items-center gap-2 rounded-full px-4 text-[13px] font-bold"
                aria-label="Copy party code"
              >
                <Copy size={15} /> {code}
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-4 rounded-2xl border border-amber-300/30 bg-amber-400/10 px-4 py-3 text-[13px] leading-relaxed text-amber-100">
              {error}
            </p>
          )}

          {/* Now playing / host controls */}
          <div className="mt-6 flex flex-col gap-4 rounded-2xl border border-line bg-ink/50 p-4 sm:flex-row sm:items-center">
            {nowPlaying?.track ? (
              <>
                {nowPlaying.track.artwork && (
                  <Artwork src={nowPlaying.track.artwork} eager className="h-16 w-16 flex-none rounded-xl object-cover" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-fog">
                    {nowPlaying.playing ? 'Now playing' : 'Paused'}
                  </p>
                  <p className="mt-1 truncate text-[16px] font-bold text-cream">{cleanTitle(nowPlaying.track.title)}</p>
                  <p className="truncate text-[13px] text-fog">{creditLine(nowPlaying.track)}</p>
                </div>
                {nowPlaying.playing && <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full bg-cobalt-bright" />}
              </>
            ) : (
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-fog">Now playing</p>
                <p className="mt-1 text-[15px] font-semibold text-cream">Nothing yet — add a song below.</p>
              </div>
            )}
            <div className="flex flex-none flex-wrap gap-2">
              {role === 'host' ? (
                <button
                  onClick={() => void playPartyQueue()}
                  disabled={!items.length}
                  className="btn-cobalt flex min-h-[48px] items-center gap-2 rounded-full px-5 text-[13px] font-bold disabled:opacity-50"
                >
                  <Play size={16} className="fill-current" />
                  {queueLive ? 'Restart party queue' : 'Play party queue'}
                </button>
              ) : (
                <button
                  onClick={() => setListenAlong(!listenAlong)}
                  aria-pressed={listenAlong}
                  className={`flex min-h-[48px] items-center gap-2 rounded-full px-5 text-[13px] font-bold ${listenAlong ? 'btn-cobalt' : 'btn-glass'}`}
                >
                  <Headphones size={16} />
                  {listenAlong ? 'Listening along' : 'Listen along'}
                </button>
              )}
            </div>
          </div>
          {role === 'host' && queueLive && (
            <p className="mt-3 text-[12px] font-medium text-emerald-300">
              Live queue is on — songs friends add will join your player automatically.
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-6 px-5 pt-8 md:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* Add songs */}
        <section aria-label="Add songs to the party">
          <h2 className="flex items-center gap-2 font-display text-[22px] font-semibold text-cream">
            <Plus size={19} className="text-cobalt-bright" /> Add a song
          </h2>
          <div className="relative mt-4">
            <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fog" />
            <label className="sr-only" htmlFor="party-search">Search songs to add</label>
            <input
              id="party-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search songs, artists…"
              autoComplete="off"
              className="h-[52px] w-full rounded-full border border-line bg-panel pl-11 pr-12 text-[14px] font-medium text-cream outline-none transition placeholder:text-fog/70 focus:border-cobalt-bright"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="icon-btn absolute right-1.5 top-1/2 h-11 w-11 -translate-y-1/2"
              >
                <X size={17} />
              </button>
            )}
          </div>
          <div className="mt-3 space-y-1.5">
            {searching && (
              <p className="flex items-center gap-2 px-2 py-4 text-[13px] text-fog" role="status">
                <Loader2 size={15} className="animate-spin" /> Searching…
              </p>
            )}
            {searchError && !searching && (
              <p role="alert" className="px-2 py-4 text-[13px] text-fog">{searchError}</p>
            )}
            {!searching && query.trim().length >= 2 && !results.length && !searchError && (
              <p className="px-2 py-4 text-[13px] text-fog">No songs found for “{query.trim()}”.</p>
            )}
            {results.map((track) => {
              const inQueue = items.some((i) => i.track.id === track.id)
              return (
                <div key={track.id} className="flex items-center gap-3 rounded-2xl border border-line bg-panel px-3 py-2.5">
                  {track.artwork && <Artwork src={track.artwork} className="h-11 w-11 flex-none rounded-lg object-cover" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold text-cream">{cleanTitle(track.title)}</span>
                    <span className="block truncate text-[12px] text-fog">{creditLine(track)} · {fmtTime(track.duration)}</span>
                  </span>
                  <button
                    onClick={() => void addTrack(track, myName)}
                    className={`flex min-h-[44px] flex-none items-center gap-1.5 rounded-full px-4 text-[12.5px] font-bold ${inQueue ? 'btn-glass' : 'btn-cobalt'}`}
                    aria-label={inQueue ? `Vote for ${cleanTitle(track.title)}` : `Add ${cleanTitle(track.title)} to party queue`}
                  >
                    {inQueue ? <><ThumbsUp size={14} /> Vote</> : <><Plus size={14} /> Add</>}
                  </button>
                </div>
              )
            })}
          </div>
        </section>

        {/* Live queue */}
        <section aria-label="Party live queue">
          <h2 className="flex items-center gap-2 font-display text-[22px] font-semibold text-cream">
            <ListMusic size={19} className="text-cobalt-bright" /> Live queue
            <span className="text-[12px] font-semibold text-fog">most votes first</span>
          </h2>
          {!sorted.length ? (
            <div className="mt-4">
              <EmptyState
                title="The queue is empty"
                hint="Search on the left and add the first song — friends can vote it up."
              />
            </div>
          ) : (
            <ol className="mt-4 space-y-1.5">
              {sorted.map((item, i) => {
                const isCurrent = currentId === item.track.id || nowPlaying?.track?.id === item.track.id
                return (
                  <li
                    key={item.id}
                    className={`flex items-center gap-3 rounded-2xl border px-3 py-2.5 ${isCurrent ? 'border-cobalt/60 bg-cobalt/[0.14]' : 'border-line bg-panel'}`}
                  >
                    <span className="w-6 flex-none text-center font-display text-[15px] font-semibold text-fog">{i + 1}</span>
                    {item.track.artwork && <Artwork src={item.track.artwork} className="h-11 w-11 flex-none rounded-lg object-cover" />}
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[13.5px] font-semibold ${isCurrent ? 'text-cobalt-bright' : 'text-cream'}`}>
                        {cleanTitle(item.track.title)}
                      </span>
                      <span className="block truncate text-[12px] text-fog">
                        {creditLine(item.track)} · added by {item.addedBy}
                      </span>
                    </span>
                    {isCurrent && nowPlaying?.playing && <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full bg-cobalt-bright" />}
                    <button
                      onClick={() => void toggleVote(item.id)}
                      aria-label={`Vote for ${cleanTitle(item.track.title)}`}
                      className="chip flex min-h-[44px] flex-none items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-bold"
                    >
                      <ThumbsUp size={14} /> {item.voters.length}
                    </button>
                    {(role === 'host' || item.addedById === partyMyId()) && (
                      <button
                        onClick={() => void removeItem(item.id)}
                        aria-label={`Remove ${cleanTitle(item.track.title)} from party queue`}
                        className="icon-btn h-11 w-11 flex-none"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </li>
                )
              })}
            </ol>
          )}

          <div className="mt-6 flex flex-wrap gap-2.5">
            {role === 'host' ? (
              <button
                onClick={() => { void endParty(); navigate('/party') }}
                className="flex min-h-[48px] items-center gap-2 rounded-full border border-red-400/40 bg-red-500/10 px-5 text-[13px] font-bold text-red-200 transition hover:bg-red-500/20"
              >
                <X size={16} /> End party
              </button>
            ) : (
              <button
                onClick={() => { leaveParty(); navigate('/party') }}
                className="btn-glass flex min-h-[48px] items-center gap-2 rounded-full px-5 text-[13px] font-bold"
              >
                <LogOut size={16} /> Leave party
              </button>
            )}
            <Link to="/" className="btn-glass flex min-h-[48px] items-center rounded-full px-5 text-[13px] font-bold">
              Back to Home
            </Link>
          </div>
        </section>
      </div>
    </PageShell>
  )
}
