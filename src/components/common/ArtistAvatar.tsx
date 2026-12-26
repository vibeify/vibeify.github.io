import { memo, useEffect, useRef, useState } from 'react'
import { useArtistImage } from '../../hooks/useArtistImage'
import { useSettings } from '../../store/settings'
import { artworkSrcSet, hiResArtwork } from '../../utils/format'

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('') || 'V'

interface ArtistAvatarProps {
  name: string
  /** Size / positioning classes for the circular frame, e.g. "h-32 w-32". */
  className?: string
  /** Extra classes for the photo itself, e.g. a hover scale. */
  imgClassName?: string
  /** Hero avatars should not lazy-load (they are the LCP element). */
  eager?: boolean
  /** Rendered width hint for srcset, e.g. "40px" or "(max-width: 767px) 128px, 160px". */
  sizes?: string
}

/**
 * Circular artist photo (Spotify style). Shows a shimmer + initials while
 * the real photo loads, and a premium cobalt/ink monogram when no exact
 * artist photo exists. Never falls back to a song poster.
 *
 * Deezer's canonical photo is 1000px; srcset/sizes make a 32px row
 * avatar fetch the 56/250px variant instead. Lazy + low priority by
 * default, eager + high priority for heroes, Data Saver caps at 250px.
 * A name change crossfades from the previous photo (exact cached URL)
 * instead of flashing the monogram.
 */
export const ArtistAvatar = memo(function ArtistAvatar({
  name,
  className = '',
  imgClassName = '',
  eager = false,
  sizes,
}: ArtistAvatarProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(eager || typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (near || !rootRef.current) return
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) { setNear(true); io.disconnect() } },
      { rootMargin: '400px' },
    )
    io.observe(rootRef.current)
    return () => io.disconnect()
  }, [near])
  const image = useArtistImage(name, near)
  const dataSaver = useSettings((s) => s.dataSaver)
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  // loaded/failed are keyed by URL, so a name change needs no reset.
  const src = image.status === 'ready' && failedSrc !== image.src ? image.src : null
  const showPhoto = !!src && loadedSrc === src

  const [lastLoaded, setLastLoaded] = useState<{ canonical: string; currentSrc: string } | null>(null)
  const [underlay, setUnderlay] = useState<string | null>(null)
  const [prevName, setPrevName] = useState(name)
  if (name !== prevName) {
    setPrevName(name)
    setUnderlay(
      lastLoaded && lastLoaded.canonical !== src ? lastLoaded.currentSrc : null,
    )
  }
  useEffect(() => {
    if (!showPhoto || !underlay) return
    const t = setTimeout(() => setUnderlay(null), 550)
    return () => clearTimeout(t)
  }, [showPhoto, underlay])

  const markLoaded = (canonical: string, el: HTMLImageElement) => {
    setLastLoaded((prev) =>
      prev?.canonical === canonical && prev.currentSrc === (el.currentSrc || el.src)
        ? prev
        : { canonical, currentSrc: el.currentSrc || el.src },
    )
    setLoadedSrc(canonical)
  }
  const onImgLoad = (canonical: string, el: HTMLImageElement) => {
    if (typeof el.decode === 'function') {
      el.decode().then(
        () => markLoaded(canonical, el),
        () => markLoaded(canonical, el),
      )
    } else {
      markLoaded(canonical, el)
    }
  }

  const srcSet = src
    ? artworkSrcSet(src, dataSaver ? [56, 128, 250] : eager ? [56, 128, 250, 400, 500, 800] : [56, 128, 250, 400, 500])
    : undefined

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className={`relative flex-none overflow-hidden rounded-full bg-[linear-gradient(145deg,#3454a1,#20211f_72%)] [container-type:inline-size] ${className}`}
    >
      {/* Monogram underlay: visible while loading and as the no-photo fallback */}
      <span className="absolute inset-0 grid place-items-center font-display font-semibold tracking-wide text-cream/90 [font-size:36cqw]">
        {initialsOf(name)}
      </span>
      {image.status === 'loading' && !underlay && (
        <span className="skeleton absolute inset-0 opacity-60" />
      )}
      {underlay && (
        <img
          src={underlay}
          alt=""
          aria-hidden="true"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          fetchPriority="low"
          className={`absolute inset-0 h-full w-full object-cover object-top ${imgClassName}`}
        />
      )}
      {src && (
        <img
          src={hiResArtwork(src, eager && !dataSaver ? 500 : dataSaver ? 128 : 250)}
          srcSet={srcSet}
          sizes={
            srcSet
              ? (sizes ?? (eager ? '(max-width: 640px) 112px, 176px' : '(max-width: 640px) 128px, 160px'))
              : undefined
          }
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          fetchPriority={eager ? 'high' : 'low'}
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0 && loadedSrc !== src) markLoaded(src, el)
          }}
          onLoad={(e) => onImgLoad(src, e.currentTarget)}
          onError={() => setFailedSrc(src)}
          className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500 ${
            showPhoto ? 'opacity-100' : 'opacity-0'
          } ${imgClassName}`}
        />
      )}
      <span className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-cream/10" />
    </div>
  )
})
