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

// Stable word box: weight/spacing NEVER change with state (a bold switch
// reflows the whole line and every following word shifts sideways).
// Emphasis is paint-only (colour / glow / fill) — zero geometry change.
const BASE =
  'lyr-word relative inline-block rounded-lg transition-[opacity,text-shadow] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)]'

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
      className={`lyr-letter-box inline-block ${cls}`}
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

  // Sweep/karaoke keep the SAME gradient paint in every state (next=0%,
  // sung=100%). Switching gradient->flat colour at the last word's end
  // was the visible blink; now the fill simply arrives and holds.
  if ((style === 'light-sweep' || style === 'karaoke') && !preview) {
    const pct = state === 'sung' ? '100%' : state === 'next' ? '0%' : undefined
    return (
      <span
        ref={ref}
        onClick={onClick}
        className={`${BASE} ${className} ${style === 'light-sweep' ? 'lyr-sweep' : ''}`}
        style={{
          ...(pct ? { ['--fill-pct' as string]: pct } : {}),
          backgroundImage: style === 'light-sweep'
            ? 'linear-gradient(90deg,#ffffff 0%,#ffffff calc(var(--fill-pct,0%) - 1%),rgba(255,255,255,0.38) calc(var(--fill-pct,0%) + 1%))'
            : 'linear-gradient(90deg,var(--color-cobalt-bright) 0%,var(--color-cobalt-bright) calc(var(--fill-pct,0%) - 2%),#ffffff var(--fill-pct,0%),rgba(242,240,233,0.32) calc(var(--fill-pct,0%) + 2%))',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }}
      >
        {word}
      </span>
    )
  }

  if (state !== 'now') {
    const sung = state === 'sung'
    return (
      <span
        ref={ref}
        onClick={onClick}
        className={`${BASE} ${className} ${
          sung
            ? 'text-white'
            : 'text-white/[0.38]'
        }`}
      >
        {/* Letter style keeps the same letter boxes in every state, so
            entering/leaving 'now' never changes the word's width. */}
        {style === 'letter'
          ? graphemes(word).map((ch, i) => (
              <span key={i} className="lyr-letter-box inline-block">{ch}</span>
            ))
          : word}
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
          className={`${BASE} ${className} lyr-sweep ${preview ? 'lyr-fill-loop' : ''}`}
          style={{
            // Silky thin light: a narrow bright core with feathered edges,
            // sung part settles to soft cream-blue, upcoming stays dim.
            backgroundImage:
              'linear-gradient(90deg,#ffffff 0%,#ffffff calc(var(--fill-pct,0%) - 1%),rgba(255,255,255,0.38) calc(var(--fill-pct,0%) + 1%))',
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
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
          className={`${BASE} ${className} ${preview ? 'lyr-fill-loop' : ''}`}
          style={{
            backgroundImage:
              'linear-gradient(90deg,var(--color-cobalt-bright) 0%,var(--color-cobalt-bright) calc(var(--fill-pct,0%) - 2%),#ffffff var(--fill-pct,0%),rgba(242,240,233,0.32) calc(var(--fill-pct,0%) + 2%))',
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
          }}
        >
          {word}
        </span>
      )

    case 'aurora':
      return (
        <span ref={ref} onClick={onClick} className={`${BASE} ${className} lyr-aurora ${preview ? 'lyr-fill-loop' : ''}`}>{word}</span>
      )
    case 'spotlight':
      return (
        <span ref={ref} onClick={onClick} className={`${BASE} ${className} lyr-spotlight text-white`}>{word}</span>
      )
    case 'rise':
      return (
        <span ref={ref} onClick={onClick} className={`${BASE} ${className} lyr-rise text-white`}>{word}</span>
      )
    case 'letter':
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className}`}
        >
          {letters(
            word,
            'lyr-letter',
            // Stagger + letter duration stay inside the word span so
            // the flash never runs ahead into the next word/line.
            (i) => (i / Math.max(1, word.length)) * durMs * 0.55,
            Math.max(120, durMs * 0.45),
          )}
        </span>
      )

    default:
      return (
        <span
          ref={ref}
          onClick={onClick}
          className={`${BASE} ${className} text-white`}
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
    const id = setInterval(() => { if (!document.hidden) setCycle((c) => c + 1) }, 2300)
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
