import { Loader2, Moon, Radio, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DJ_MOODS, type DjMoodId } from '../../services/dj'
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
 * AI DJ mood mixes, Sleep timer and Song Radio — one glance,
 * one tap each.
 */
export function FeatureHub() {
  const startAiDj = usePlayer((s) => s.startAiDj)
  const startRadio = usePlayer((s) => s.startRadio)
  const current = usePlayer((s) => s.current)
  const sessionLabel = usePlayer((s) => s.sessionLabel)
  const setSleepTimer = usePlayer((s) => s.setSleepTimer)
  const setSleepAtTrackEnd = usePlayer((s) => s.setSleepAtTrackEnd)
  const recent = useLibrary((s) => s.recent)
  const liked = useLibrary((s) => s.liked)
  const [djLoading, setDjLoading] = useState<DjMoodId | null>(null)
  const sleepLabel = useSleepRemaining()

  const playDj = async (id: DjMoodId) => {
    if (djLoading) return
    setDjLoading(id)
    try { await startAiDj(id) } finally { setDjLoading(null) }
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
