import { motion } from 'framer-motion'
import { AudioLines, Minus, Plus, RotateCcw, Sparkles } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { engine } from '../../services/audio/engine'
import { getLyrics, peekLyrics, type LyricLine, type Lyrics } from '../../services/lyrics'
import { usePlayer } from '../../store/player'
import { LYRICS_FLASH_STYLES, useSettings } from '../../store/settings'
import type { Track } from '../../types'
import { FlashWord } from './lyricsFlash'
import { cleanTitle } from '../../utils/format'
import { useUi } from '../../store/ui'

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

const LEAD = -0.1 // flash a hair BEHIND the vocal: ahead feels broken, a touch late feels locked
const HOLD_MS = 2500 // manual-scroll hold before auto-scroll resumes
const ANCHOR = 0.46 // active line held just above centre (Apple-Music style)

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches


function graphemeList(word: string): string[] {
  try {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    return [...seg.segment(word)].map((s) => s.segment)
  } catch {
    return Array.from(word)
  }
}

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
  // Song pace: median seconds/word across normal sung lines, so a slow
  // ballad's words stretch with the vocal instead of racing ahead of it.
  const paces: number[] = []
  lines.forEach((line, i) => {
    const n = line.text.split(/\s+/).filter(Boolean).length
    const gap = (lines[i + 1]?.time ?? line.time + 4.5) - line.time
    if (n >= 3 && gap >= 1.5 && gap <= 9) paces.push(gap / n)
  })
  paces.sort((a, b) => a - b)
  const pace = paces.length
    ? Math.min(0.95, Math.max(0.45, paces[Math.floor(paces.length / 2)]))
    : 0.68
  return lines.map((line, i) => {
    const words = line.text.split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const next = lines[i + 1]?.time
    const gap = next != null ? next - line.time : Math.max(3.5, words.length * pace)
    const natural = Math.max(2.4, words.length * pace)
    // Sweep covers ~90% of the line span (last word then holds); only a
    // truly long instrumental gap caps it so words don't crawl forever.
    // Hard cap at the next line: the flash must never run past this
    // line into the next one (short/duplicate-timestamp gaps included).
    const cap = next != null ? Math.max(0.15, gap - 0.08) : Infinity
    const span = Math.min(
      cap,
      Math.max(
        Math.min(0.6, cap),
        gap > natural * 1.9 ? natural * 1.15 : Math.min(gap - 0.12, Math.max(natural, gap * 0.9)),
      ),
    )
    // Syllable weight: vowel clusters + Devanagari matras approximate how
    // long a word is held. Last word sustains, first gets attack time.
    const weights = words.map((w, k) => {
      const clean = w.replace(/[^\p{L}\p{N}\p{M}]/gu, '')
      const syllables = Math.max(
        1,
        (clean.toLowerCase().match(/[aeiouy]+/g) ?? []).length +
          (clean.match(/[\u093e-\u094c\u0902\u0903]/g) ?? []).length * 0.7,
      )
      let weight = 0.5 + syllables * 0.45 + Math.sqrt(clean.length || 1) * 0.16
      if (k === 0) weight *= 1.1
      if (k === words.length - 1) weight *= 2.2 // hold the last word
      return weight
    })
    const total = weights.reduce((a, b) => a + b, 0)
    // Phrase breaths live INSIDE the span (previously added on top, which
    // pushed later words out of sync with the line end).
    const pauses: number[] = words.map((w, k) =>
      k >= words.length - 1 ? 0 : /[.!?…]$/.test(w) ? 0.16 : /[,;:]$/.test(w) ? 0.1 : 0,
    )
    const pauseTotal = pauses.reduce((a, b) => a + b, 0)
    const singSpan = Math.max(0.4, span - pauseTotal)
    const MIN = Math.min(0.16, singSpan / words.length)
    let durs = weights.map((w) => (w / total) * singSpan)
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
      cursor += durs[k] + pauses[k]
      return timing
    })
  })
}

/** Binary search: last line whose time <= t (+lead). */
function activeAt(lines: LyricLine[], t: number, offset = 0): number {
  let lo = 0
  let hi = lines.length - 1
  let idx = -1
  const target = t + LEAD + offset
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

/** One lyric line, memoised: a word/line change re-renders only the
 *  active + neighbouring rows, never the whole list (the old jank). */
const LyricRow = memo(function LyricRow(props: {
  line: LyricLine
  index: number
  signed: number
  isActive: boolean
  activeWord: number
  timings: WordTiming[] | null
  style: ReturnType<typeof useSettings.getState>['lyricsFlashStyle']
  gapBefore: boolean
  gapAfter: boolean
  registerRef: (i: number, el: HTMLButtonElement | null) => void
  setNowWord: (el: HTMLSpanElement | null) => void
  onTapLine: (line: LyricLine, index: number) => void
  onTapWord: (e: React.MouseEvent, t: WordTiming, li: number, wi: number) => void
}) {
  const { line, index, signed, isActive, activeWord, timings, style } = props
  const dist = Math.abs(signed)
  // Apple Music depth: active pure bright, upcoming dim-but-readable,
  // past melts away. Blur ONLY on the two nearest lines (static filter,
  // never transitioned) so the compositor isn't repainting the list.
  const opacity = isActive ? 1 : signed < 0 ? (dist === 1 ? 0.24 : 0.16) : dist === 1 ? 0.46 : dist === 2 ? 0.34 : 0.26
  // Active line stays razor sharp; every other line sits in a slight
  // depth blur (nearest readable, farther softer) like Apple Music focus.
  const blur = isActive ? 0 : dist === 1 ? 1.1 : dist === 2 ? 1.9 : 2.6
  const scale = isActive ? 1 : 0.985
  return (
    <div className="lyr-row">
      {props.gapBefore && (
        <div className="lyr-gap-space" aria-hidden />
      )}
      <button
        ref={(el) => props.registerRef(index, el)}
        onClick={() => props.onTapLine(line, index)}
        aria-current={isActive ? 'true' : undefined}
        aria-label={`Jump to: ${line.text || 'instrumental'}`}
        className={`lyr-line block w-full origin-left py-[0.34em] text-left md:py-[0.36em] ${isActive ? 'lyr-line-active text-white' : 'text-white'}`}
        style={{
          opacity,
          transform: `scale(${scale}) translateZ(0)`,
          filter: blur ? `blur(${blur}px)` : undefined,
          // Only the active +-1 rows get compositor layers, and never
          // for filter: promoting blurred text is what made scrolling
          // repaint the whole list on phones.
          willChange: dist <= 1 ? 'transform, opacity' : undefined,
          // Opacity/scale glide; blur value snaps. Animating filter
          // blur on every neighbouring row during the scroll spring
          // was the main lyrics jank — the crossfade masks the snap.
          transition:
            'opacity 0.52s cubic-bezier(0.22,1,0.36,1), transform 0.52s cubic-bezier(0.22,1,0.36,1)',
        }}
      >
        {isActive && timings?.length
          ? timings.map((timing, k) => {
              const state = k === activeWord ? 'now' : k < activeWord ? 'sung' : 'next'
              return (
                <FlashWord
                  key={`${k}-${style}`}
                  ref={state === 'now' ? props.setNowWord : undefined}
                  word={timing.word}
                  state={state}
                  style={style}
                  duration={timing.end - timing.start}
                  className="mr-[0.24em] last:mr-0"
                  onClick={(e) => props.onTapWord(e, timing, index, k)}
                />
              )
            })
          : line.text
            ? line.text.split(/\s+/).filter(Boolean).map((w, k, arr) => (
                <span key={k} className={`lyr-word relative inline-block ${k < arr.length - 1 ? 'mr-[0.24em]' : ''}`}>{style === 'letter' ? graphemeList(w).map((ch, j) => <span key={j} className="lyr-letter-box inline-block">{ch}</span>) : w}</span>
              ))
            : '♪'}
      </button>
      {props.gapAfter && (
        <div className="lyr-gap-space" aria-hidden />
      )}
    </div>
  )
})

export function LyricsPanel({ track }: { track: Track }) {
  const seek = usePlayer((s) => s.seek)
  const flashStyle = useSettings((s) => s.lyricsFlashStyle)
  const globalOffset = useSettings((s) => s.lyricsSyncOffsetSec)
  const songOffset = useSettings((s) => s.lyricsSyncBySong[track.id] ?? 0)
  const setSongOffset = useSettings((s) => s.setLyricsSyncForSong)
  const setFlashStyle = useSettings((s) => s.setLyricsFlashStyle)
  // + offset = lyrics shown earlier (fixes lyrics that feel late).
  const offset = globalOffset + songOffset
  const offsetRef = useRef(offset)
  useEffect(() => {
    offsetRef.current = offset
  }, [offset])
  // The style Krishna explicitly picked in Settings always wins. Forcing
  // 'minimal' under OS reduced-motion made every choice look identical.
  const effectiveStyle = flashStyle
  // Instant first paint when lyrics were prefetched.
  const [fetched, setFetched] = useState<{ id: string; lyrics: Lyrics | null } | null>(null)
  // Prefetched lyrics render instantly (derived); fetched state is tagged
  // by track id so a track change never shows the previous song's lyrics.
  // NB: peekLyrics null = known miss. `??` would treat it as "not
  // loaded" and spin on "Finding lyrics" forever for prefetched misses.
  const peeked = peekLyrics(track)
  const lyrics: Lyrics | null | undefined =
    peeked !== undefined ? peeked : fetched?.id === track.id ? fetched.lyrics : undefined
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
  const scrollVelRef = useRef(0) // spring velocity (px/s), kept across retargets
  const scrollTargetRef = useRef<number | null>(null)
  const scrollIndexRef = useRef<number | null>(null) // line the spring is centring
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const positionedRef = useRef(false)
  const programmaticRef = useRef(false) // our own scroll must not trigger manual-hold
  const nowWordRef = useRef<HTMLSpanElement | null>(null) // active word el (karaoke fill vars)
  const fillShownRef = useRef(0) // smoothed fill actually painted
  const fillWordRef = useRef('') // line:word the smoothed fill belongs to
  const fillAtRef = useRef(0) // last fill paint (dt-based smoothing)
  const registerRef = useCallback((i: number, el: HTMLButtonElement | null) => {
    lineRefs.current[i] = el
  }, [])
  const setNowWord = useCallback((el: HTMLSpanElement | null) => {
    nowWordRef.current = el
  }, [])

  // Load (or reuse in-flight prefetch). Keyed by track id via parent `key`,
  // but stay correct if the track prop ever changes in place.
  useEffect(() => {
    if (peekLyrics(track) !== undefined) return
    let alive = true
    getLyrics(track)
      .then((result) => {
        if (alive) setFetched({ id: track.id, lyrics: result })
      })
      .catch(() => {
        if (alive) setFetched({ id: track.id, lyrics: null })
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
    scrollVelRef.current = 0
    scrollTargetRef.current = null
    scrollIndexRef.current = null
  }, [])

  // ScrollTop that puts `index`'s centre on the anchor, measured from live
  // rects — NOT offsetTop. offsetTop was computed against estimated
  // (content-visibility) row heights above, so as rows rendered at their
  // real (often taller, wrapped) height the active/flash line drifted
  // below the visible area while auto-scroll kept "working".
  // Cached measure: the rAF spring + drift check used to call
  // getBoundingClientRect twice per frame (forced layout at 60fps).
  // The target is scroll-invariant, so reuse it for ~500ms; explicit
  // scrolls pass force=true for an exact fresh measure.
  const targetCacheRef = useRef<{ index: number; target: number; at: number } | null>(null)
  const targetForLine = useCallback((index: number, force = false): number | null => {
    const cached = targetCacheRef.current
    if (!force && cached && cached.index === index && performance.now() - cached.at < 500) {
      return cached.target
    }
    const box = listRef.current
    const line = lineRefs.current[index]
    if (!box || !line) return null
    const boxRect = box.getBoundingClientRect()
    const lineRect = line.getBoundingClientRect()
    const max = Math.max(0, box.scrollHeight - box.clientHeight)
    const target = Math.min(
      max,
      Math.max(0, box.scrollTop + (lineRect.top - boxRect.top) + lineRect.height / 2 - box.clientHeight * ANCHOR),
    )
    targetCacheRef.current = { index, target, at: performance.now() }
    return target
  }, [])

  const scrollToLine = useCallback(
    (index: number, instant = false) => {
      const box = listRef.current
      const target = targetForLine(index, true)
      if (!box || target == null) return
      if (instant || reducedMotion()) {
        cancelScrollAnim()
        programmaticRef.current = true
        box.scrollTop = target
        // Second pass next frame: activating a line re-renders it as word
        // spans, which can change its height/wrapping after this measure.
        requestAnimationFrame(() => {
          const again = targetForLine(index, true)
          if (again != null && listRef.current) listRef.current.scrollTop = again
        })
        setTimeout(() => { programmaticRef.current = false }, 80)
        return
      }
      // Critically-damped spring toward the target. Retargeting mid-flight
      // (next line arrives) keeps velocity, so motion never restarts or
      // jitters — it just bends toward the new line. Buttery at 60fps.
      scrollTargetRef.current = target
      scrollIndexRef.current = index
      programmaticRef.current = true
      if (animRef.current) return // spring already running; it reads the new target
      let last = performance.now()
      const step = (now: number) => {
        // Re-measure the destination periodically (targetForLine caches
        // ~500ms): row heights change as lines activate (word spans),
        // so a target captured once can go stale mid-glide.
        const live = scrollIndexRef.current != null ? targetForLine(scrollIndexRef.current) : null
        const dest = live ?? scrollTargetRef.current
        if (dest == null) { animRef.current = 0; return }
        scrollTargetRef.current = dest
        const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000))
        last = now
        // Substepped spring: stable at any refresh rate (60/90/120Hz),
        // snappy settle like Apple Music without overshoot bounce.
        const stiffness = 86
        const damping = 2 * Math.sqrt(stiffness) * 1.04
        const steps = Math.max(1, Math.round(dt / (1 / 240)))
        const h = dt / steps
        let nextTop = box.scrollTop
        for (let k = 0; k < steps; k++) {
          const accel = stiffness * (dest - nextTop) - damping * scrollVelRef.current
          scrollVelRef.current += accel * h
          nextTop += scrollVelRef.current * h
        }
        // One write per frame, and none at all for sub-pixel moves
        // (each scrollTop write repaints the masked, blurred list).
        if (Math.abs(nextTop - box.scrollTop) > 0.05) box.scrollTop = nextTop
        if (Math.abs(dest - box.scrollTop) < 0.5 && Math.abs(scrollVelRef.current) < 8) {
          box.scrollTop = dest
          scrollVelRef.current = 0
          scrollTargetRef.current = null
          scrollIndexRef.current = null
          animRef.current = 0
          setTimeout(() => { programmaticRef.current = false }, 80)
          return
        }
        animRef.current = requestAnimationFrame(step)
      }
      animRef.current = requestAnimationFrame(step)
    },
    [cancelScrollAnim, targetForLine],
  )

  /* ---------- rAF sync against the audio clock ---------- */
  useEffect(() => {
    if (!synced) return
    let raf = 0
    let lastClock = Number.NaN
    let lastFullAt = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (document.hidden) return // no work while tab is backgrounded
      const t = engine.audio.currentTime
      const off = offsetRef.current
      // Paused (clock frozen): full tick at 2fps is plenty for
      // resize/hold-expiry recovery; playing changes t every frame.
      const clock = t + off
      const nowMs = performance.now()
      if (clock === lastClock && nowMs - lastFullAt < 500) return
      lastClock = clock
      lastFullAt = nowMs
      const idx = activeAt(synced, t, off)
      if (idx !== activeRef.current) {
        activeRef.current = idx
        setActiveIndex(idx)
        if (idx >= 0 && Date.now() >= holdUntilRef.current) {
          scrollToLine(idx, !positionedRef.current)
          positionedRef.current = true
        }
      }
      // Word-by-word flash: which word of the active line is being
      // sung (binary search — this runs every frame).
      let word = -1
      if (idx >= 0) {
        const words = wordTimings[idx] ?? []
        const target = t + LEAD + off
        let lo = 0
        let hi = words.length - 1
        while (lo <= hi) {
          const mid = (lo + hi) >> 1
          if (words[mid].start <= target) {
            word = mid
            lo = mid + 1
          } else {
            hi = mid - 1
          }
        }
      }
      if (word !== wordRef.current) {
        wordRef.current = word
        setActiveWord(word)
      }
      // Instrumental gap: line finished (or not started) and next vocal is
      // far away -> empty space instead of a stuck line (no dots).
      const nextTime = synced[idx + 1]?.time
      const lineEnd = idx >= 0 ? (wordTimings[idx]?.at(-1)?.end ?? synced[idx].time) : 0
      const lt = t + off // lyric-clock time
      const gapNow =
        (idx < 0 && (synced[0]?.time ?? 0) - lt > 2.2) ||
        (idx >= 0 && nextTime != null && lt > lineEnd + 0.35 && nextTime - lt > 2.2)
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
          const raw = Math.min(1, Math.max(0, (t + LEAD + off - w.start) / Math.max(0.05, w.end - w.start)))
          // Ease the tail so the fill glides into 100% and holds there
          // (last word especially) instead of snapping/blinking at the
          // end. Smoothing only ever lags the target, never runs ahead
          // of the vocal; a new word snaps to its own true progress.
          const key = `${idx}:${word}`
          if (fillWordRef.current !== key) { fillWordRef.current = key; fillShownRef.current = raw }
          const target = raw >= 1 ? 1 : raw - 0.05 * Math.sin(Math.PI * raw)
          // Frame-rate independent smoothing (the old fixed 0.35/frame
          // converged twice as fast on 120Hz phones as on 60Hz).
          const dtMs = Math.min(50, Math.max(1, nowMs - (fillAtRef.current || nowMs)))
          fillAtRef.current = nowMs
          const alpha = 1 - Math.exp(-dtMs / 38)
          const shown = fillShownRef.current + (target - fillShownRef.current) * alpha
          const next = Math.abs(target - shown) < 0.002 ? target : shown
          // Write CSS vars only when the painted value actually moves.
          if (Math.abs(next - fillShownRef.current) > 0.0005 || next === target) {
            fillShownRef.current = next
            el.style.setProperty('--fill-pct', `${(next * 100).toFixed(1)}%`)
            el.style.setProperty('--fill-num', next.toFixed(3))
          }
        }
      }
      // Safety net: if active line drifted far from anchor (resize, panel
      // reopen, missed scroll) and user isn't holding, glide back.
      if (idx >= 0 && !animRef.current && Date.now() >= holdUntilRef.current) {
        const box = listRef.current
        const target = targetForLine(idx)
        // Tight threshold: the old 35%-of-height slack let the active line
        // sit below the fold (past the mask fade) before correcting.
        if (box && target != null && Math.abs(box.scrollTop - target) > Math.max(40, box.clientHeight * 0.1)) {
          scrollToLine(idx, !positionedRef.current)
          positionedRef.current = true
        }
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [synced, wordTimings, scrollToLine, targetForLine])

  // Offset changes need no effect: the rAF tick re-evaluates the active
  // line with the new offset on its next frame and glides to it.

  // First paint of synced lyrics: jump straight to the current line
  // (before paint, so there's no visible scroll from the top).
  useLayoutEffect(() => {
    if (!synced || positionedRef.current) return
    const idx = activeAt(synced, engine.audio.currentTime, offsetRef.current)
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
    // Real user scroll only: wheel / touch-drag / scrollbar drag.
    // NOT pointerdown on a line (a tap must seek + auto-scroll, not
    // hold) — scrollbar presses land on the box itself, lines don't.
    const onScrollbarDown = (e: PointerEvent) => {
      if (e.target === box) onUserScroll()
    }
    box.addEventListener('wheel', onUserScroll, { passive: true })
    box.addEventListener('touchmove', onUserScroll, { passive: true })
    box.addEventListener('pointerdown', onScrollbarDown, { passive: true })
    return () => {
      box.removeEventListener('wheel', onUserScroll)
      box.removeEventListener('touchmove', onUserScroll)
      box.removeEventListener('pointerdown', onScrollbarDown)
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current)
      cancelScrollAnim()
    }
  }, [synced, cancelScrollAnim, scrollToLine])

  // Container resize (rotation, panel open animation, dvh change): the
  // anchor moves with clientHeight, so re-centre the active line at once.
  useEffect(() => {
    const box = listRef.current
    if (!box || !synced || typeof ResizeObserver === 'undefined') return
    let first = true
    let lastW = 0
    let lastH = 0
    let queued = 0
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (first) {
        first = false
        lastW = rect?.width ?? 0
        lastH = rect?.height ?? 0
        return
      }
      if (rect && Math.abs(rect.width - lastW) < 2 && Math.abs(rect.height - lastH) < 2) return
      lastW = rect?.width ?? lastW
      lastH = rect?.height ?? lastH
      // Coalesce bursts (rotation, dvh settle) into one re-centre.
      if (queued) return
      queued = requestAnimationFrame(() => {
        queued = 0
        if (activeRef.current >= 0 && Date.now() >= holdUntilRef.current) {
          scrollToLine(activeRef.current, true)
        }
      })
    })
    ro.observe(box)
    return () => {
      ro.disconnect()
      if (queued) cancelAnimationFrame(queued)
    }
  }, [synced, scrollToLine])

  const onTapLine = useCallback((line: LyricLine, index: number) => {
    seek(Math.max(0, line.time - offsetRef.current))
    // Immediate highlight + glide, don't wait for the next rAF tick.
    activeRef.current = index
    setActiveIndex(index)
    wordRef.current = 0
    setActiveWord(0)
    holdUntilRef.current = 0
    scrollToLine(index)
  }, [seek, scrollToLine])

  const onTapWord = useCallback((e: React.MouseEvent, timing: WordTiming, lineIndex: number, wordIndex: number) => {
    e.stopPropagation()
    seek(Math.max(0, timing.start - offsetRef.current))
    activeRef.current = lineIndex
    setActiveIndex(lineIndex)
    wordRef.current = wordIndex
    setActiveWord(wordIndex)
    holdUntilRef.current = 0
    scrollToLine(lineIndex)
  }, [seek, scrollToLine])

  /* ---------- states (fixed height: player controls never shift) ---------- */
  if (lyrics === undefined) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col justify-center gap-5" aria-label="Loading lyrics">
        {[72, 88, 60, 80, 52].map((w, i) => (
          <div
            key={i}
            className="h-8 animate-pulse rounded-full bg-white/[0.08] sm:h-10"
            style={{ width: `${w}%`, animationDelay: `${i * 130}ms`, opacity: 1 - i * 0.14 }}
          />
        ))}
        <p className="pt-3 text-[11px] font-bold uppercase tracking-[0.28em] text-cream/45">Finding lyrics</p>
      </div>
    )
  }

  if (!lyrics || lyrics.instrumental) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
        <span className="lyr-empty-icon grid h-16 w-16 place-items-center rounded-full text-cream/85">
          <AudioLines size={24} />
        </span>
        <p className="text-[26px] font-extrabold tracking-[-0.02em] text-cream">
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
    const fmtOffset = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2).replace(/0$/, '')}s`
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col">
      <div
        ref={listRef}
        className="lyr-list no-scrollbar relative min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]"
        aria-label="Synced lyrics"
      >
        {/* Spacers let the first/last lines reach the 40% anchor point. */}
        <div className="lyr-spacer-top" aria-hidden />
        {synced.map((line, i) => {
          // Clamped: beyond +-3 the styling is identical, and a stable
          // value lets memo skip re-rendering far rows on line changes.
          const signed = Math.max(-3, Math.min(3, activeIndex < 0 ? i + 1 : i - activeIndex))
          const isActive = i === activeIndex
          return (
            <LyricRow
              key={`${line.time}-${i}`}
              line={line}
              index={i}
              signed={signed}
              isActive={isActive}
              activeWord={isActive ? activeWord : -1}
              timings={isActive ? wordTimings[i] ?? null : null}
              style={effectiveStyle}
              gapBefore={inGap && activeIndex < 0 && i === 0}
              gapAfter={inGap && isActive}
              registerRef={registerRef}
              setNowWord={setNowWord}
              onTapLine={onTapLine}
              onTapWord={onTapWord}
            />
          )
        })}
        <p className="pb-2 pt-6 text-[10px] font-bold uppercase tracking-[0.3em] text-cream/35">
          Lyrics via LRCLIB · tap a line to jump
        </p>
        <div className="lyr-spacer-bottom" aria-hidden />
      </div>
      {/* Sync adjust: LRCLIB timing vs this stream version can drift.
          + shows lyrics earlier (lyrics feel late), − delays them.
          Saved per song; global default lives in Settings. */}
      <div className="flex flex-none flex-wrap items-center justify-between gap-2 pb-1 pt-1.5">
        <div className="lyr-sync flex items-center gap-0.5 rounded-full px-1 py-0.5 opacity-70 transition-opacity duration-300 hover:opacity-100 focus-within:opacity-100">
          <button
            onClick={() => setSongOffset(track.id, songOffset - 0.25)}
            className="grid h-11 w-11 place-items-center rounded-full text-cream/80 transition hover:bg-white/10 active:scale-90"
            aria-label="Delay lyrics by 0.25 seconds"
            title="Lyrics ahead? Delay them (−0.25s)"
          >
            <Minus size={15} />
          </button>
          <span key={offset} className="lyr-sync-value inline-block min-w-[64px] sm:min-w-[76px] text-center text-[10px] font-bold uppercase tracking-[0.14em] text-cream/80">
            Sync {offset === 0 ? '0s' : fmtOffset(offset)}
          </span>
          <button
            onClick={() => setSongOffset(track.id, songOffset + 0.25)}
            className="grid h-11 w-11 place-items-center rounded-full text-cream/80 transition hover:bg-white/10 active:scale-90"
            aria-label="Show lyrics 0.25 seconds earlier"
            title="Lyrics late? Show them earlier (+0.25s)"
          >
            <Plus size={15} />
          </button>
          {songOffset !== 0 && (
            <button
              onClick={() => setSongOffset(track.id, 0)}
              className="grid h-11 w-11 place-items-center rounded-full text-fog transition hover:bg-white/10 hover:text-cream active:scale-90"
              aria-label="Reset sync for this song"
              title="Reset sync"
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
        <button
          onClick={() => {
            const i = LYRICS_FLASH_STYLES.findIndex((x) => x.id === flashStyle)
            const next = LYRICS_FLASH_STYLES[(i + 1) % LYRICS_FLASH_STYLES.length]
            setFlashStyle(next.id)
            useUi.getState().toast(`Lyrics animation: ${next.label}`)
          }}
          className="lyr-sync flex min-h-[44px] flex-none items-center gap-2 rounded-full px-4 text-[12px] font-bold text-cream transition hover:bg-white/10 active:scale-95"
          aria-label={`Lyrics animation: ${LYRICS_FLASH_STYLES.find((x) => x.id === flashStyle)?.label}. Tap for next style`}
          title="Change lyrics animation style"
        >
          <Sparkles size={15} /> {LYRICS_FLASH_STYLES.find((x) => x.id === flashStyle)?.label}
        </button>
      </div>
      </div>
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: reducedMotion() ? 0 : 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="lyr-list no-scrollbar h-full min-h-0 flex-1 overflow-y-auto overscroll-contain py-8"
      aria-label="Lyrics"
    >
      {lyrics.plain?.split('\n').map((line, i) => (
        <p
          key={i}
          className={`py-[0.3em] text-[27px] font-[760] leading-[1.28] tracking-[-0.032em] text-white/75 sm:text-[36px] ${
            line.trim() ? '' : 'py-3'
          }`}
        >
          {line}
        </p>
      ))}
      <p className="pb-2 pt-6 text-[10px] font-bold uppercase tracking-[0.3em] text-cream/35">
        Plain lyrics via {lyrics.source ?? 'LRCLIB'}
      </p>
    </motion.div>
  )
}
