import { useState } from 'react'
import { hiResArtwork } from '../../utils/format'

/**
 * Artwork image with a smooth fade-in on load (no pop-in), lazy by default.
 * Requests the 500x500 CDN variant; if that 404s, falls back to the
 * original URL, and if that fails too, hides instead of showing a
 * broken-image icon. Cached images show instantly.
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
  if (!src || failed >= 2) return null
  const hiRes = hiResArtwork(src, eager ? 500 : 250)
  const current = failed === 0 ? hiRes : src
  return (
    <img
      src={current}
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
      className={`artwork-fade ${loaded ? 'is-loaded' : ''} ${className}`}
    />
  )
}
