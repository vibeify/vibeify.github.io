import { forwardRef, useEffect, useState } from 'react'
import type { LyricsFlashStyle } from '../../store/settings'

/**
 * One lyrics word rendered in the chosen flash style. Shared by the live
 * LyricsPanel and the Settings preview so the preview is exactly what plays.
 *
 * Karaoke/underline progress comes from CSS vars (--fill-pct / --fill-num)
 * that the LyricsPanel rAF loop writes directly on the active word element
 * (no React state per frame). In preview mode a CSS loop animates the vars.
 */

export type WordState = 'now' | 'sung' | 'next'

interface FlashWordProps {
  word: string
  state: WordState
  style: LyricsFlashStyle
  /** Seconds this word is sung for (letter/wave stagger timing). */
  duration?: number
  /** Settings preview: loop the animation instead of rAF-driven vars. */
  preview?: boolean
  className?: string
  onClick?: (e: React.MouseEvent) => void
}

const BASE =
  'relative inline-block origin-bottom rounded-lg transition-[opacity,transform,color,text-shadow,background-color,box-shadow,filter] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)]'

/** Grapheme clusters, so Devanagari conjuncts/matras never split apart. */
function graphemes(word: string): string[] {
  try {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    return [...seg.segment(word)].map((s) => s.segment)
  } catch {
    return Array.from(word)
  }
}

function letters(word: string, cls: string, delayFor: (i: number) => number, dur?: number) {
  return graphemes(word).map((ch, i) => (
    <span
      key={i}
      className={`inline-block ${cls}`}
      style={{
        animationDelay: `${delayFor(i)}ms`,
        ...(dur ? { animationDuration: `${dur}ms` } : {}),
      }}
    >
      {ch}
    </span>
  ))
}

export const FlashWord = forwardRef<HTMLSpanElement, FlashWordProps>(function FlashWord(
  { word, state, style, duration = 0.5, preview = false, className = '', onClick },
  ref,
) {
  const durMs = Math.max(160, duration * 1000)

  if (state !== 'now') {
    const sung = state === 'sung'
    return (
      <span
        ref={ref}
        onClick={onClick}
        className={`${BASE} ${className} ${
          sung
            ? style === 'light-sweep' || style === 'karaoke' || style === 'letter'
              ? 'text-[#d7e3fa]'
              : 'text-cream/85'
            : 'text-cream/40'
        }`}
      >
        {word}
      </span>
    )
  }

  switch (style) {
    case 'light-sweep':
      // A bright light band travels left→right across the word over its
      // duration (band centre maps --fill-pct 0–100% to -20%–120% so it
      // enters and exits fully); letters flare as it passes, then settle
      // to the sung colour. Thin elegant band, soft glow only.
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} lyr-sweep font-bold ${preview ? 'lyr-fill-loop' : ''}`}
          style={{
            transform: 'scale(1.008)',
            // Silky thin light: a narrow bright core with feathered edges,
            // sung part settles to soft cream-blue, upcoming stays dim.
            backgroundImage:
              'linear-gradient(90deg,#dbe7ff 0%,#eaf1ff calc(var(--fill-pct,0%) * 1.3 - 22%),#ffffff calc(var(--fill-pct,0%) * 1.3 - 16%),#f4f8ff calc(var(--fill-pct,0%) * 1.3 - 10%),rgba(255,255,255,0.42) calc(var(--fill-pct,0%) * 1.3 - 3%),rgba(255,255,255,0.3) calc(var(--fill-pct,0%) * 1.3 + 3%))',
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
            filter: 'drop-shadow(0 0 10px rgba(143,176,236,0.34))',
          }}
        >
          {word}
        </span>
      )

    case 'pill':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} px-[0.22em] py-[0.02em] font-bold text-white`}
          style={{
            transform: 'scale(1.06) translateY(-1px)',
            background: 'linear-gradient(145deg, var(--color-cobalt-bright), var(--color-cobalt) 55%, var(--accent-deep, #2a4484))',
            boxShadow: '0 8px 26px -4px var(--color-cobalt), inset 0 1px 0 rgba(255,255,255,0.4)',
          }}
        >
          {word}
        </span>
      )

    case 'karaoke':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} font-bold ${preview ? 'lyr-fill-loop' : ''}`}
          style={{
            transform: 'scale(1.02)',
            backgroundImage:
              'linear-gradient(90deg,var(--color-cobalt-bright) 0%,var(--color-cobalt-bright) calc(var(--fill-pct,0%) - 2%),#ffffff var(--fill-pct,0%),rgba(242,240,233,0.32) calc(var(--fill-pct,0%) + 2%))',
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
            filter: 'drop-shadow(0 0 8px rgba(74,111,196,0.28))',
          }}
        >
          {word}
        </span>
      )

    case 'neon':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} lyr-neon font-bold text-white`}
          style={{ transform: 'scale(1.03)' }}
        >
          {word}
        </span>
      )

    case 'underline':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} font-bold text-white ${preview ? 'lyr-fill-loop' : ''}`}
          style={{
            transform: 'scale(1.02)',
            textShadow: '0 0 12px rgba(74,111,196,0.35)',
          }}
        >
          {word}
          <span
            aria-hidden
            className="absolute -bottom-[0.06em] left-0 h-[0.13em] w-full origin-left rounded-full opacity-100"
            style={{
              transform: 'scaleX(var(--fill-num,0))',
              background: 'linear-gradient(90deg, var(--color-cobalt), var(--color-cobalt-bright))',
              boxShadow: '0 0 14px var(--color-cobalt-bright)',
            }}
          />
        </span>
      )

    case 'bounce':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} lyr-bounce font-bold text-white`}
          style={{ textShadow: '0 0 12px rgba(74,111,196,0.4)' }}
        >
          {word}
        </span>
      )

    case 'wave':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} font-bold text-white`}
          style={{ textShadow: '0 0 10px rgba(74,111,196,0.32)' }}
        >
          {letters(word, 'lyr-wave-letter', (i) => i * 34)}
        </span>
      )

    case 'letter':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} font-bold`}
          style={{ transform: 'scale(1.02)' }}
        >
          {letters(
            word,
            'lyr-letter',
            (i) => (i / Math.max(1, word.length)) * durMs,
            Math.max(320, durMs * 0.6),
          )}
        </span>
      )

    case 'minimal':
    default:
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} font-bold text-white`}
          style={{ transform: 'scale(1.02)' }}
        >
          {word}
        </span>
      )
  }
})

/**
 * Settings preview: the sample word loops the chosen animation.
 * Remounts on a cycle so one-shot keyframes (bounce/wave/letter) replay.
 */
export function FlashPreview({ style }: { style: LyricsFlashStyle }) {
  const [cycle, setCycle] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setCycle((c) => c + 1), 2300)
    return () => clearInterval(id)
  }, [])
  return (
    <span className="text-[22px] font-extrabold leading-none tracking-[-0.02em]" aria-hidden>
      <FlashWord
        key={cycle}
        word="Vibeify"
        state="now"
        style={style}
        duration={1.4}
        preview
      />
    </span>
  )
}
