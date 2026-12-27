import { Music2 } from 'lucide-react'
import { memo, useCallback, useEffect, useState } from 'react'
import { useSettings } from '../../store/settings'
import { artworkSrcSet, hiResArtwork } from '../../utils/format'

/**
 * Artwork with a branded placeholder behind it: while the image loads
 * (or if it never does) the tile shows a soft cobalt gradient + note
 * instead of a blank/black square, then the cover fades in over it.
 *
 * Sizing: callers pass `sizes` for their real rendered width (a 44px
 * queue thumb, a 190px card, a 440px hero); srcset offers the CDN's
 * real size ladder (Saavn/iTunes/Deezer/…) so the browser downloads
 * only what the tile + DPR need. Lazy + low priority by default;
 * `eager` (hero / now-playing) is high priority. Data Saver caps the
 * ladder at 250px. A failed variant falls back to the original URL,
 * then to the placeholder.
 *
 * Track change in a reused tile (mini player): the previous cover
 * stays as an underlay and the new one crossfades over it once
 * decoded — never a placeholder flash between songs.
 */
export const Artwork = memo(function Artwork({
  src,
  alt = '',
  className = '',
  eager = false,
  sizes,
}: {
  src?: string
  alt?: string
  className?: string
  eager?: boolean
  /** Rendered width hint for srcset, e.g. "44px" or "(max-width: 767px) 148px, 190px". */
  sizes?: string
}) {
  // State is tagged with its src: a new src derives fresh defaults
  // during render instead of resetting via an effect.
  const [state, setState] = useState({ src, loaded: false, failed: 0 })
  const loaded = state.src === src ? state.loaded : false
  const failed = state.src === src ? state.failed : 0 // 0 sized variant, 1 original, 2 give up
  const dataSaver = useSettings((s) => s.dataSaver)

  // Crossfade underlay: last cover that actually decoded here.
  // Exact URL the browser picked from srcset (currentSrc): reusing it
  // for the underlay hits cache instead of downloading another size.
  const [lastLoaded, setLastLoaded] = useState<
    { canonical?: string; currentSrc: string } | undefined
  >(undefined)
  const [underlay, setUnderlay] = useState<string | undefined>(undefined)
  const [prevSrc, setPrevSrc] = useState(src)
  if (src !== prevSrc) {
    setPrevSrc(src)
    setUnderlay(
      lastLoaded && lastLoaded.canonical !== src ? lastLoaded.currentSrc : undefined,
    )
  }
  // Drop the underlay once the new cover has faded in over it.
  useEffect(() => {
    if (!loaded || !underlay) return
    const t = setTimeout(() => setUnderlay(undefined), 550)
    return () => clearTimeout(t)
  }, [loaded, underlay])

  const markLoaded = (forSrc: string | undefined, currentSrc?: string) => {
    if (forSrc && currentSrc)
      setLastLoaded((prev) =>
        prev?.canonical === forSrc && prev.currentSrc === currentSrc
          ? prev
          : { canonical: forSrc, currentSrc },
      )
    setState((prev) =>
      prev.src === forSrc && prev.loaded ? prev : { src: forSrc, loaded: true, failed: prev.src === forSrc ? prev.failed : 0 },
    )
  }
  // Decode before fading in: a big cover decoding mid-fade is the
  // classic first-frame jank on phones. Small lazy tiles skip the
  // decode() promise chain — with 100+ cards on Home the promise +
  // extra state update per image cost more than the fade saves.
  const onImgLoad = (el: HTMLImageElement) => {
    const forSrc = src
    const currentSrc = el.currentSrc || el.src
    if (eager && typeof el.decode === 'function') {
      el.decode().then(
        () => markLoaded(forSrc, currentSrc),
        () => markLoaded(forSrc, currentSrc),
      )
    } else {
      markLoaded(forSrc, currentSrc)
    }
  }

  const fallback = src ? hiResArtwork(src, eager && !dataSaver ? 500 : dataSaver ? 150 : 250) : ''
  const current = failed === 0 ? fallback : src
  const srcSet =
    failed === 0 && src
      ? artworkSrcSet(
          src,
          dataSaver
            ? [50, 100, 150, 250]
            : eager
              ? [50, 100, 150, 250, 400, 500, 600, 800, 1000]
              : [50, 100, 150, 250, 400, 500, 600],
        )
      : undefined
  const sizesAttr = srcSet
    ? (sizes ?? (eager ? '(max-width: 640px) 84vw, 440px' : '(max-width: 640px) 42vw, 190px'))
    : undefined

  // Stable ref: an inline ref re-fires on every render of every card.
  // Already-cached images fade in on this frame instead of waiting
  // for a load event that may have fired before handlers attached.
  const imgRef = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete && el.naturalWidth > 0) {
        setLastLoaded((prev) =>
          prev && prev.canonical === src && prev.currentSrc === (el.currentSrc || el.src)
            ? prev
            : { canonical: src, currentSrc: el.currentSrc || el.src },
        )
        setState((prev) =>
          prev.src === src && prev.loaded
            ? prev
            : { src, loaded: true, failed: prev.src === src ? prev.failed : 0 },
        )
      }
    },
    [src],
  )

  return (
    <span className={`artwork-wrap ${className}`} aria-hidden={alt ? undefined : true}>
      <span className="artwork-placeholder" aria-hidden="true">
        <Music2 className="artwork-placeholder-icon" strokeWidth={1.6} />
      </span>
      {underlay && (
        <img
          src={underlay}
          alt=""
          aria-hidden="true"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          fetchPriority="low"
          className="artwork-fade is-loaded"
        />
      )}
      {src && failed < 2 && (
        <img
          src={current}
          srcSet={srcSet}
          sizes={sizesAttr}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          fetchPriority={eager ? 'high' : 'low'}
          ref={imgRef}
          onLoad={(e) => onImgLoad(e.currentTarget)}
          onError={() => {
            setState((prev) => ({
              src,
              loaded: false,
              failed: fallback === src ? 2 : (prev.src === src ? prev.failed : 0) + 1,
            }))
          }}
          className={`artwork-fade ${loaded ? 'is-loaded' : ''}`}
        />
      )}
    </span>
  )
})
