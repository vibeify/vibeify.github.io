import { Music2 } from 'lucide-react'
import { useState } from 'react'
import { useSettings } from '../../store/settings'
import { hiResArtwork } from '../../utils/format'

/**
 * Artwork with a branded placeholder behind it: while the image loads
 * (or if it never does) the tile shows a soft cobalt gradient + note
 * instead of a blank/black square, then the cover fades in over it.
 * Lazy by default; 250px CDN variant (500 eager), original-URL fallback.
 * The wrapper carries the caller's sizing/rounding classes; the img
 * always fills it, so existing layouts are unchanged.
 */
export function Artwork({
  src,
  alt = '',
  className = '',
  eager = false,
}: {
  src?: string
  alt?: string
  className?: string
  eager?: boolean
}) {
  // State is tagged with its src: a new src derives fresh defaults
  // during render instead of resetting via an effect.
  const [state, setState] = useState({ src, loaded: false, failed: 0 })
  const loaded = state.src === src ? state.loaded : false
  const failed = state.src === src ? state.failed : 0 // 0 hi-res, 1 original, 2 give up
  const setLoaded = (v: boolean) =>
    setState((prev) =>
      prev.src === src && prev.loaded === v ? prev : { src, loaded: v, failed },
    )
  const setFailed = (fn: (f: number) => number) =>
    setState({ src, loaded: false, failed: fn(failed) })
  const dataSaver = useSettings((s) => s.dataSaver)
  const hiRes = src ? hiResArtwork(src, eager && !dataSaver ? 500 : dataSaver ? 150 : 250) : ''
  const current = failed === 0 ? hiRes : src
  // Responsive variants: phones on 1x displays download the 250px CDN
  // file, retina/large tiles get 500px — same artwork, less data.
  const srcSet =
    failed === 0 && src && hiResArtwork(src, 250) !== src
      ? dataSaver
        ? `${hiResArtwork(src, 150)} 150w, ${hiResArtwork(src, 250)} 250w`
        : `${hiResArtwork(src, 250)} 250w, ${hiResArtwork(src, 500)} 500w`
      : undefined
  return (
    <span className={`artwork-wrap ${className}`} aria-hidden={alt ? undefined : true}>
      <span className="artwork-placeholder" aria-hidden="true">
        <Music2 className="artwork-placeholder-icon" strokeWidth={1.6} />
      </span>
      {src && failed < 2 && (
        <img
          src={current}
          srcSet={srcSet}
          sizes={srcSet ? (eager ? '(max-width: 640px) 80vw, 400px' : '(max-width: 640px) 45vw, 200px') : undefined}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          fetchPriority={eager ? 'high' : 'low'}
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0) setLoaded(true)
          }}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false)
            setFailed((f) => (hiRes === src ? 2 : f + 1))
          }}
          className={`artwork-fade ${loaded ? 'is-loaded' : ''}`}
        />
      )}
    </span>
  )
}
