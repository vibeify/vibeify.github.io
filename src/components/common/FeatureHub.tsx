import { Loader2, Moon, PartyPopper, Radio, Sparkles, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DJ_MOODS, type DjMoodId } from '../../services/dj'
import { normalizePartyCode, useParty } from '../../services/party'
import { useAuth } from '../../store/auth'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { useUi } from '../../store/ui'

function useSleepRemaining() {
  const sleepEndsAt = usePlayer((s) => s.sleepEndsAt)
  const sleepStartedAt = usePlayer((s) => s.sleepStartedAt)
  const sleepAtTrackEnd = usePlayer((s) => s.sleepAtTrackEnd)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!sleepEndsAt) return
    const t = setInterval(() => setNow(Date.now()), 1000) // label is m:ss
    return () => clearInterval(t)
  }, [sleepEndsAt])
  if (sleepAtTrackEnd) return 'Stops at end of track'
  if (!sleepEndsAt) return null
  // Cap at set duration (stale clock read 15:20 for a 15 min timer).
  const leftSec = Math.max(0, Math.min(
    Math.ceil((sleepEndsAt - now) / 1000),
    sleepStartedAt ? Math.ceil((sleepEndsAt - sleepStartedAt) / 1000) : Number.POSITIVE_INFINITY,
  ))
  const m = Math.floor(leftSec / 60)
  const s = leftSec % 60
  return `Stops in ${m}:${String(s).padStart(2, '0')}`
}

/**
 * Premium feature hub (Features page, reached from the menu):
 * AI DJ mood mixes, Party Mode live queue, Sleep timer and
 * Song Radio — one glance, one tap each.
 */
export function FeatureHub() {
  const navigate = useNavigate()
  const user = useAuth((s) => s.user)
  const startAiDj = usePlayer((s) => s.startAiDj)
  const startRadio = usePlayer((s) => s.startRadio)
  const current = usePlayer((s) => s.current)
  const sessionLabel = usePlayer((s) => s.sessionLabel)
  const setSleepTimer = usePlayer((s) => s.setSleepTimer)
  const setSleepAtTrackEnd = usePlayer((s) => s.setSleepAtTrackEnd)
  const recent = useLibrary((s) => s.recent)
  const liked = useLibrary((s) => s.liked)
  const partyCode = useParty((s) => s.code)
  const partySync = useParty((s) => s.sync)
  const createParty = useParty((s) => s.createParty)
  const [djLoading, setDjLoading] = useState<DjMoodId | null>(null)
  const [partyBusy, setPartyBusy] = useState(false)
  const [joinCode, setJoinCode] = useState('')
  const sleepLabel = useSleepRemaining()
  const myName = user?.displayName?.trim() || 'Host'

  const playDj = async (id: DjMoodId) => {
    if (djLoading) return
    setDjLoading(id)
    try { await startAiDj(id) } finally { setDjLoading(null) }
  }

  const makeParty = async () => {
    if (partyCode) { navigate(`/party/${partyCode}`); return }
    setPartyBusy(true)
    try {
      const code = await createParty(myName)
      if (code) navigate(`/party/${code}`)
    } finally { setPartyBusy(false) }
  }

  const radioSeed = current || recent[0] || liked[0]
  const playRadio = () => {
    if (!radioSeed) {
      useUi.getState().toast('Play a song first, then start its radio')
      return
    }
    void startRadio(radioSeed)
  }

  return (
      <div className="grid gap-3.5 md:grid-cols-2 md:gap-4">
        {/* AI DJ */}
        <div id="feature-ai-dj" className="relative scroll-mt-24 overflow-hidden rounded-[24px] border border-cobalt/40 bg-gradient-to-br from-cobalt/[0.28] via-panel to-panel p-5 shadow-2xl shadow-black/40 sm:p-6">
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-cobalt-bright/25 blur-[70px]" />
          <div className="relative">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-cobalt-bright">
              <Sparkles size={14} /> AI DJ
            </p>
            <h3 className="mt-2 font-display text-[24px] font-semibold leading-tight text-cream">
              Pick a mood. I will mix the set.
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-fog">
              Taste-aware songs, sequenced warm-up to peak to cool-down, blended with crossfade.
            </p>
            {sessionLabel?.startsWith('AI DJ') && (
              <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-cobalt/25 px-3 py-1.5 text-[12px] font-bold text-cream">
                <span className="h-2 w-2 animate-pulse rounded-full bg-cobalt-bright" /> {sessionLabel} is playing
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {DJ_MOODS.map((m) => (
                <button
                  key={m.id}
                  onClick={() => void playDj(m.id)}
                  disabled={!!djLoading}
                  aria-label={`Play AI DJ ${m.label}: ${m.tagline}`}
                  className="chip flex min-h-[44px] items-center gap-2 rounded-full px-4 text-[13px] font-bold disabled:opacity-60"
                >
                  {djLoading === m.id && <Loader2 size={14} className="animate-spin" />}
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Party Mode */}
        <div id="feature-party" className="relative scroll-mt-24 overflow-hidden rounded-[24px] border border-line bg-gradient-to-br from-[#54401f]/60 via-panel to-panel p-5 shadow-2xl shadow-black/40 sm:p-6">
          <div aria-hidden className="pointer-events-none absolute -left-16 -top-16 h-48 w-48 rounded-full bg-amber-400/15 blur-[70px]" />
          <div className="relative">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-amber-300">
              <PartyPopper size={14} /> Party Mode · Listen Together
            </p>
            <h3 className="mt-2 font-display text-[24px] font-semibold leading-tight text-cream">
              One queue. Everyone adds.
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-fog">
              Listen together: share a link, friends add songs and vote — the most loved play first, live.
            </p>
            {partyCode && (
              <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-amber-400/15 px-3 py-1.5 text-[12px] font-bold text-amber-200">
                <span className="h-2 w-2 animate-pulse rounded-full bg-amber-300" />
                Party {partyCode} · {partySync === 'live' ? 'Live sync on' : 'Local party'}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => void makeParty()}
                disabled={partyBusy}
                className="btn-primary flex min-h-[48px] items-center gap-2 rounded-full px-5 text-[13px] font-bold disabled:opacity-60"
              >
                {partyBusy ? <Loader2 size={16} className="animate-spin" /> : <Users size={16} />}
                {partyCode ? 'Open my party' : 'Start a party'}
              </button>
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  const code = normalizePartyCode(joinCode)
                  if ((code.length === 8 || code.length === 6)) navigate(`/party/${code}`)
                  else useUi.getState().toast('Enter the 8-character party code')
                }}
              >
                <label className="sr-only" htmlFor="party-join-code">Party code</label>
                <input
                  id="party-join-code"
                  value={joinCode}
                  onChange={(e) => setJoinCode(normalizePartyCode(e.target.value))}
                  placeholder="Enter party code"
                  autoCapitalize="characters"
                  autoComplete="off"
                  aria-label="Enter party code"
                  className="h-12 w-44 rounded-full border border-line bg-ink/70 px-4 text-center text-[14px] font-bold uppercase tracking-[0.14em] text-cream outline-none transition placeholder:normal-case placeholder:tracking-normal placeholder:text-fog/70 focus:border-cobalt-bright"
                />
                <button type="submit" aria-label="Join party with the code you entered" title="Enter a party code, then tap Join" className="btn-glass flex min-h-[48px] items-center whitespace-nowrap rounded-full px-4 text-[13px] font-bold">
                  Join
                </button>
              </form>
            </div>
          </div>
        </div>

        {/* Sleep timer */}
        <div id="feature-sleep" className="scroll-mt-24 rounded-[24px] border border-line bg-panel p-5 sm:p-6">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-cobalt-bright">
            <Moon size={14} /> Sleep Timer
          </p>
          <h3 className="mt-2 font-display text-[20px] font-semibold text-cream">
            {sleepLabel || 'Drift off to music'}
          </h3>
          <p className="mt-1 text-[13px] text-fog">Playback fades out gently when time is up.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {[15, 30, 45, 60].map((m) => (
              <button
                key={m}
                onClick={() => setSleepTimer(m)}
                className="chip flex min-h-[44px] items-center rounded-full px-4 text-[13px] font-bold"
                aria-label={`Sleep timer ${m} minutes`}
              >
                {m} min
              </button>
            ))}
            <button
              onClick={() => setSleepAtTrackEnd(true)}
              className="chip flex min-h-[44px] items-center rounded-full px-4 text-[13px] font-bold"
            >
              End of track
            </button>
            {sleepLabel && (
              <button
                onClick={() => setSleepTimer(null)}
                className="chip flex min-h-[44px] items-center rounded-full px-4 text-[13px] font-bold text-red-300"
              >
                Turn off
              </button>
            )}
          </div>
        </div>

        {/* Song Radio */}
        <div id="feature-radio" className="scroll-mt-24 rounded-[24px] border border-line bg-panel p-5 sm:p-6">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-cobalt-bright">
            <Radio size={14} /> Song Radio
          </p>
          <h3 className="mt-2 font-display text-[20px] font-semibold text-cream">
            {sessionLabel?.startsWith('Radio') ? sessionLabel : 'More like this, endlessly'}
          </h3>
          <p className="mt-1 text-[13px] text-fog">
            {radioSeed
              ? 'A station built from this song, similar artists and your taste.'
              : 'Play any song and turn it into a personal station.'}
          </p>
          <button
            onClick={playRadio}
            className="btn-cobalt mt-4 flex min-h-[48px] items-center gap-2 rounded-full px-5 text-[13px] font-bold"
          >
            <Radio size={16} /> Start radio
          </button>
        </div>
      </div>
  )
}
