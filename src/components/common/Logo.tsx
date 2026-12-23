import { Link } from 'react-router-dom'

export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="flex-none overflow-visible">
      <rect x="1" y="1" width="62" height="62" rx="14" fill="#20211F" stroke="#30312E" />
      <path d="M14 14 L29 50 Q32 55 35 50 L50 14 L41 14 L32 36 L23 14 Z" fill="#3454A1" />
      <rect x="10" y="26" width="3.5" height="12" rx="1.75" fill="#F2F0E9" />
      <rect x="50.5" y="26" width="3.5" height="12" rx="1.75" fill="#F2F0E9" />
    </svg>
  )
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex min-h-[44px] items-center gap-3" aria-label="VIBEIFY home">
      <LogoMark />
      {!compact && (
        <span className="leading-none">
          <span className="block text-[17px] font-extrabold tracking-[0.22em] text-cream">
            VIBE<span className="text-cobalt-bright">IFY</span>
          </span>
          <span className="mt-1 block text-[9px] font-semibold tracking-[0.34em] text-fog">
            FEEL THE MUSIC
          </span>
        </span>
      )}
    </Link>
  )
}
