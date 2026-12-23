import { motion } from 'framer-motion'
import { Mic2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { engine } from '../../services/audio/engine'
import { getLyrics, peekLyrics, type LyricLine, type Lyrics } from '../../services/lyrics'
import { usePlayer } from '../../store/player'
import { useSettings } from '../../store/settings'
import type { Track } from '../../types'
import { FlashWord } from './lyricsFlash'
import { cleanTitle } from '../../utils/format'

/**
 * Lyrics for the current track (LRCLIB), Apple-Music smooth:
 *  - rAF loop reads audio.currentTime directly; state changes only when the
 *    active line actually changes, so highlighting lands exactly on time.
 *  - Auto-scroll is a manually eased scrollTop animation (active line held
 *    at ~40% height), cancelled instantly by manual scroll, resuming after
 *    a short hold.
 *  - Lines cross-fade scale/opacity/blur with distance from the active line.
 *  - Prefetched lyrics render instantly from cache (no skeleton flash).
 */

const LEAD = 0.08 // highlight a hair early so it feels locked to the vocal
const HOLD_MS = 2500 // manual-scroll hold before auto-scroll resumes
const ANCHOR = 0.42 // active line held at 42% height (Apple-Music style)

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface WordTiming {
  word: string
  start: number
  end: number
}

/**
 * Word-by-word karaoke timings. LRCLIB gives line timestamps (no word sync),
 * so each line's span is distributed across its words proportional to word
 * length — longer words get more time, like a singer holding them.
 * Long instrumental gaps are capped so words don't crawl.
 */
function buildWordTimings(lines: LyricLine[]): WordTiming[][] {
  return lines.map((line, i) => {
    const words = line.text.split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const next = lines[i + 1]?.time
    const gap = next != null ? next - line.time : 4
    const span = Math.max(0.6, Math.min(gap - 0.18, Math.max(2.4, words.length * 0.52), 8.5))
    // sqrt length: long words held a bit longer without starving short
    // ones; punctuation adds a breath, like the singer pausing.
    const weights = words.map((w) => {
      const pause = /[.!?…]$/.test(w) ? 0.55 : /[,;:]$/.test(w) ? 0.3 : 0
      return 0.65 + Math.sqrt(w.replace(/[^\p{L}\p{N}]/gu, '').length || 1) * 0.5 + pause
    })
    const total = weights.reduce((a, b) => a + b, 0)
    // Enforce a minimum word duration (no blink-and-miss flashes) by
    // water-filling: clamp short words up, scale the rest down.
    const MIN = Math.min(0.16, span / words.length)
    let durs = weights.map((w) => (w / total) * span)
    for (let pass = 0; pass < 3; pass++) {
      const short = durs.filter((d) => d < MIN)
      if (!short.length) break
      const deficit = short.reduce((a, d) => a + (MIN - d), 0)
      const longTotal = durs.filter((d) => d >= MIN).reduce((a, d) => a + d, 0)
      if (longTotal <= deficit) break
      durs = durs.map((d) => (d < MIN ? MIN : d - deficit * (d / longTotal)))
    }
    let cursor = line.time
    return words.map((word, k) => {
      const timing = { word, start: cursor, end: cursor + durs[k] }
      cursor += durs[k]
      return timing
    })
  })
}

/** Binary search: last line whose time <= t (+lead). */
function activeAt(lines: LyricLine[], t: number): number {
  let lo = 0
  let hi = lines.length - 1
  let idx = -1
  const target = t + LEAD
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= target) {
      idx = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return idx
}

export function LyricsPanel({ track }: { track: Track }) {
  const seek = usePlayer((s) => s.seek)
  const flashStyle = useSettings((s) => s.lyricsFlashStyle)
  // Reduced motion: calm bright-bold only, no flash effects.
  const effectiveStyle = reducedMotion() ? 'minimal' : flashStyle
  // Instant first paint when lyrics were prefetched.
  const [lyrics, setLyrics] = useState<Lyrics | null | undefined>(() => peekLyrics(track))
  const [activeIndex, setActiveIndex] = useState(-1)
  const [activeWord, setActiveWord] = useState(-1)
  const [inGap, setInGap] = useState(false)
  const gapRef = useRef(false)

  const listRef = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeRef = useRef(-1)
  const wordRef = useRef(-1)
  const holdUntilRef = useRef(0)
  const animRef = useRef(0)
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const positionedRef = useRef(false)
  const programmaticRef = useRef(false) // our own scroll must not trigger manual-hold
  const nowWordRef = useRef<HTMLSpanElement | null>(null) // active word el (karaoke fill vars)

  // Load (or reuse in-flight prefetch). Keyed by track id via parent `key`,
  // but stay correct if the track prop ever changes in place.
  useEffect(() => {
    let alive = true
    const cached = peekLyrics(track)
    if (cached !== undefined) {
      setLyrics(cached)
      return
    }
    setLyrics(undefined)
    getLyrics(track).then((result) => {
      if (alive) setLyrics(result)
    })
    return () => {
      alive = false
    }
  }, [track])

  const synced = lyrics?.synced ?? null
  const wordTimings = useMemo(() => (synced ? buildWordTimings(synced) : []), [synced])

  /* ---------- eased auto-scroll ---------- */
  const cancelScrollAnim = useCallback(() => {
    if (animRef.current) cancelAnimationFrame(animRef.current)
    animRef.current = 0
  }, [])

  const scrollToLine = useCallback(
    (index: number, instant = false) => {
      const box = listRef.current
      const line = lineRefs.current[index]
      if (!box || !line) return
      const target = Math.max(
        0,
        line.offsetTop + line.offsetHeight / 2 - box.clientHeight * ANCHOR,
      )
      cancelScrollAnim()
      programmaticRef.current = true
      const done = () => {
        // Fallback: if custom animation didn't land (browser quirk), force it.
        if (Math.abs(box.scrollTop - target) > 4) {
          box.scrollTo({ top: target, behavior: instant || reducedMotion() ? 'auto' : 'smooth' })
        }
        setTimeout(() => {
          programmaticRef.current = false
        }, 80)
      }
      if (instant || reducedMotion() || Math.abs(box.scrollTop - target) < 2) {
        box.scrollTop = target
        done()
        return
      }
      const from = box.scrollTop
      const delta = target - from
      const started = performance.now()
      // Spring-like glide: duration scales with distance (short hop = snappy,
      // long jump = unhurried), easeOutQuint feather-soft landing.
      const dur = Math.min(980, Math.max(560, 520 + Math.abs(delta) * 0.55))
      const step = (now: number) => {
        const p = Math.min(1, (now - started) / dur)
        const eased = 1 - Math.pow(1 - p, 5)
        box.scrollTop = from + delta * eased
        if (p < 1) animRef.current = requestAnimationFrame(step)
        else {
          animRef.current = 0
          done()
        }
      }
      animRef.current = requestAnimationFrame(step)
    },
    [cancelScrollAnim],
  )

  /* ---------- rAF sync against the audio clock ---------- */
  useEffect(() => {
    if (!synced) return
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (document.hidden) return // no work while tab is backgrounded
      const t = engine.audio.currentTime
      const idx = activeAt(synced, t)
      if (idx !== activeRef.current) {
        activeRef.current = idx
        setActiveIndex(idx)
        if (idx >= 0 && Date.now() >= holdUntilRef.current) {
          scrollToLine(idx, !positionedRef.current)
          positionedRef.current = true
        }
      }
      // Word-by-word flash: which word of the active line is being sung.
      let word = -1
      if (idx >= 0) {
        const words = wordTimings[idx] ?? []
        for (let k = words.length - 1; k >= 0; k--) {
          if (t + LEAD >= words[k].start) {
            word = k
            break
          }
        }
      }
      if (word !== wordRef.current) {
        wordRef.current = word
        setActiveWord(word)
      }
      // Instrumental gap: line finished (or not started) and next vocal is
      // far away -> elegant pulsing dots instead of a stuck line.
      const nextTime = synced[idx + 1]?.time
      const lineEnd = idx >= 0 ? (wordTimings[idx]?.at(-1)?.end ?? synced[idx].time) : 0
      const gapNow =
        (idx < 0 && (synced[0]?.time ?? 0) - t > 2.2) ||
        (idx >= 0 && nextTime != null && t > lineEnd + 0.35 && nextTime - t > 2.2)
      if (gapNow !== gapRef.current) {
        gapRef.current = gapNow
        setInGap(gapNow)
      }
      // Karaoke/underline fill: write progress vars straight on the active
      // word element — smooth sweep, zero React re-renders per frame.
      const el = nowWordRef.current
      if (el && idx >= 0 && word >= 0) {
        const w = wordTimings[idx]?.[word]
        if (w) {
          const p = Math.min(1, Math.max(0, (t + LEAD - w.start) / Math.max(0.05, w.end - w.start)))
          el.style.setProperty('--fill-pct', `${(p * 100).toFixed(1)}%`)
          el.style.setProperty('--fill-num', p.toFixed(3))
        }
      }
      // Safety net: if active line drifted far from anchor (resize, panel
      // reopen, missed scroll) and user isn't holding, glide back.
      if (idx >= 0 && !animRef.current && Date.now() >= holdUntilRef.current) {
        const box = listRef.current
        const line = lineRefs.current[idx]
        if (box && line && box.scrollHeight > box.clientHeight + 4) {
          const target = line.offsetTop + line.offsetHeight / 2 - box.clientHeight * ANCHOR
          if (Math.abs(box.scrollTop - target) > box.clientHeight * 0.35) {
            scrollToLine(idx, !positionedRef.current)
            positionedRef.current = true
          }
        }
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [synced, wordTimings, scrollToLine])

  // First paint of synced lyrics: jump straight to the current line
  // (before paint, so there's no visible scroll from the top).
  useLayoutEffect(() => {
    if (!synced || positionedRef.current) return
    const idx = activeAt(synced, engine.audio.currentTime)
    activeRef.current = idx
    setActiveIndex(idx)
    if (idx > 0) scrollToLine(idx, true)
    positionedRef.current = true
  }, [synced, scrollToLine])

  /* ---------- manual scroll: hold, then glide back ---------- */
  useEffect(() => {
    const box = listRef.current
    if (!box || !synced) return
    const onUserScroll = () => {
      if (programmaticRef.current) return // auto-scroll itself, not the user
      holdUntilRef.current = Date.now() + HOLD_MS
      cancelScrollAnim()
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current)
      resumeTimerRef.current = setTimeout(() => {
        holdUntilRef.current = 0
        if (activeRef.current >= 0) scrollToLine(activeRef.current)
      }, HOLD_MS + 60)
    }
    // Real user scroll only: wheel / touch-drag. NOT pointerdown (a tap on a
    // line must seek + auto-scroll, not hold), NOT scroll (programmatic fires it).
    box.addEventListener('wheel', onUserScroll, { passive: true })
    box.addEventListener('touchmove', onUserScroll, { passive: true })
    return () => {
      box.removeEventListener('wheel', onUserScroll)
      box.removeEventListener('touchmove', onUserScroll)
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current)
      cancelScrollAnim()
    }
  }, [synced, cancelScrollAnim, scrollToLine])

  const onTapLine = (line: LyricLine, index: number) => {
    seek(line.time)
    // Immediate highlight + glide, don't wait for the next rAF tick.
    activeRef.current = index
    setActiveIndex(index)
    wordRef.current = 0
    setActiveWord(0)
    holdUntilRef.current = 0
    scrollToLine(index)
  }

  const onTapWord = (e: React.MouseEvent, timing: WordTiming, lineIndex: number, wordIndex: number) => {
    e.stopPropagation()
    seek(timing.start)
    activeRef.current = lineIndex
    setActiveIndex(lineIndex)
    wordRef.current = wordIndex
    setActiveWord(wordIndex)
    holdUntilRef.current = 0
    scrollToLine(lineIndex)
  }

  /* ---------- states (fixed height: player controls never shift) ---------- */
  if (lyrics === undefined) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col justify-center gap-4 px-4" aria-label="Loading lyrics">
        {[72, 88, 60, 80, 52].map((w, i) => (
          <div
            key={i}
            className="h-6 animate-pulse rounded-full bg-white/[0.07]"
            style={{ width: `${w}%`, animationDelay: `${i * 120}ms` }}
          />
        ))}
        <p className="pt-2 text-sm font-medium text-fog">Finding lyrics…</p>
      </div>
    )
  }

  if (!lyrics || lyrics.instrumental) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-full border border-line bg-panel text-fog">
          <Mic2 size={22} />
        </span>
        <p className="font-display text-xl text-cream">
          {lyrics?.instrumental ? 'Instrumental track' : 'Lyrics not available'}
        </p>
        <p className="max-w-xs text-sm leading-relaxed text-fog">
          {lyrics?.instrumental
            ? 'No words here — just feel the music.'
            : `We couldn't find lyrics for “${cleanTitle(track.title)}” yet.`}
        </p>
      </div>
    )
  }

  if (synced) {
    return (
      <div
        ref={listRef}
        className="no-scrollbar relative h-full min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-1 [-webkit-overflow-scrolling:touch] [mask-image:linear-gradient(to_bottom,transparent,black_14%,black_86%,transparent)]"
        aria-label="Synced lyrics"
      >
        {/* Spacers let the first/last lines reach the 40% anchor point. */}
        <div className="h-[30dvh]" aria-hidden />
        {synced.map((line, i) => {
          const dist = activeIndex < 0 ? i + 1 : Math.abs(i - activeIndex)
          const isActive = i === activeIndex
          const opacity = isActive ? 1 : dist === 1 ? 0.55 : dist === 2 ? 0.36 : 0.24
          const blur = isActive || reducedMotion() ? 0 : Math.min(2, dist * 0.6)
          return (
            <div key={`${line.time}-${i}`}>
            {inGap && activeIndex < 0 && i === 0 && (
              <div className="lyr-gap-dots" aria-label="Instrumental break"><span /><span /><span /></div>
            )}
            <button
              ref={(el) => {
                lineRefs.current[i] = el
              }}
              onClick={() => onTapLine(line, i)}
              aria-current={isActive ? 'true' : undefined}
              className={`block w-full origin-left rounded-xl px-3 py-3 text-left font-display text-[23px] font-semibold leading-[1.34] tracking-[-0.015em] transition-[opacity,transform,filter,color] duration-[520ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:text-[27px] md:text-[31px] ${
                isActive ? 'text-cream' : 'text-fog hover:text-cream'
              }`}
              style={{
                opacity,
                transform: `scale(${isActive ? 1.025 : 0.982}) translateY(${isActive ? 0 : 3}px) translateZ(0)`,
                filter: blur ? `blur(${blur}px)` : undefined,
                willChange: isActive ? 'transform, opacity, filter' : undefined,
              }}
            >
              {isActive && wordTimings[i]?.length ? (
                // Word-by-word flash on the active line, in the style
                // chosen in Settings → Lyrics animation.
                wordTimings[i].map((timing, k) => {
                  const state = k === activeWord ? 'now' : k < activeWord ? 'sung' : 'next'
                  return (
                    <FlashWord
                      key={`${k}-${effectiveStyle}`}
                      ref={
                        state === 'now'
                          ? (el) => {
                              nowWordRef.current = el
                            }
                          : undefined
                      }
                      word={timing.word}
                      state={state}
                      style={effectiveStyle}
                      duration={timing.end - timing.start}
                      className="mr-[0.28em] last:mr-0"
                      onClick={(e) => onTapWord(e, timing, i, k)}
                    />
                  )
                })
              ) : (
                line.text || '♪'
              )}
            </button>
            {inGap && isActive && (
              <div className="lyr-gap-dots" aria-label="Instrumental break"><span /><span /><span /></div>
            )}
            </div>
          )
        })}
        <p className="px-3 pb-2 pt-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-fog/60">
          Lyrics via LRCLIB · tap a line to jump
        </p>
        <div className="h-[36dvh]" aria-hidden />
      </div>
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: reducedMotion() ? 0 : 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="no-scrollbar h-full min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-6 [mask-image:linear-gradient(to_bottom,transparent,black_10%,black_90%,transparent)]"
      aria-label="Lyrics"
    >
      {lyrics.plain?.split('\n').map((line, i) => (
        <p
          key={i}
          className={`px-3 py-1 font-display text-[19px] font-medium leading-snug text-cream/85 sm:text-[21px] ${
            line.trim() ? '' : 'py-3'
          }`}
        >
          {line}
        </p>
      ))}
      <p className="px-3 pb-2 pt-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-fog/60">
        Lyrics via LRCLIB
      </p>
    </motion.div>
  )
}
