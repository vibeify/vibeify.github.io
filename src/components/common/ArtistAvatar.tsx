import { useState } from 'react'
import { useArtistImage } from '../../hooks/useArtistImage'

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
}

/**
 * Circular artist photo (Spotify style). Shows a shimmer + initials while
 * the real photo loads, and a premium cobalt/ink monogram when no exact
 * artist photo exists. Never falls back to a song poster.
 */
export function ArtistAvatar({ name, className = '', imgClassName = '', eager = false }: ArtistAvatarProps) {
  const image = useArtistImage(name)
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  // loaded/failed are keyed by URL, so a name change needs no reset.
  const src = image.status === 'ready' && failedSrc !== image.src ? image.src : null
  const showPhoto = !!src && loadedSrc === src

  return (
    <div
      aria-hidden="true"
      className={`relative flex-none overflow-hidden rounded-full bg-[linear-gradient(145deg,#3454a1,#20211f_72%)] [container-type:inline-size] ${className}`}
    >
      {/* Monogram underlay: visible while loading and as the no-photo fallback */}
      <span className="absolute inset-0 grid place-items-center font-display font-semibold tracking-wide text-cream/90 [font-size:36cqw]">
        {initialsOf(name)}
      </span>
      {image.status === 'loading' && <span className="skeleton absolute inset-0 opacity-60" />}
      {src && (
        <img
          src={src}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500 ${
            showPhoto ? 'opacity-100' : 'opacity-0'
          } ${imgClassName}`}
        />
      )}
      <span className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-cream/10" />
    </div>
  )
}
