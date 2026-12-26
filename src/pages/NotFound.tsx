import { Compass, Disc3, Home, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageShell } from '../components/common/ui'

/** Premium 404 — unknown routes land here instead of silently bouncing home. */
export default function NotFound() {
  return (
    <PageShell>
      <div className="grid place-items-center px-5 py-16 md:py-24">
        <div className="w-full max-w-lg text-center">
          <span className="mx-auto grid h-20 w-20 place-items-center rounded-[24px] bg-cobalt/[0.18] text-cobalt-bright shadow-lg shadow-cobalt/20">
            <Disc3 size={38} />
          </span>
          <p className="eyebrow mt-7">404 · Off the tracklist</p>
          <h1 className="mt-3 font-display text-[40px] font-semibold leading-[1.05] text-cream md:text-[54px]">
            This song <em className="text-cobalt-bright">doesn’t exist.</em>
          </h1>
          <p className="mx-auto mt-4 max-w-md text-[15px] leading-relaxed text-fog">
            The page you’re looking for may have moved, or the link is wrong.
            Head back home and keep the music playing.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link
              to="/"
              className="btn-cobalt flex min-h-[52px] items-center justify-center gap-2 whitespace-nowrap rounded-full px-7 text-sm font-bold"
            >
              <Home size={17} /> Back home
            </Link>
            <Link
              to="/explore"
              className="btn-glass flex min-h-[52px] items-center justify-center gap-2 whitespace-nowrap rounded-full px-7 text-sm font-bold text-cream"
            >
              <Compass size={17} /> Explore music
            </Link>
            <Link
              to="/search"
              className="btn-glass flex min-h-[52px] items-center justify-center gap-2 whitespace-nowrap rounded-full px-7 text-sm font-bold text-cream"
            >
              <Search size={17} /> Search songs
            </Link>
          </div>
        </div>
      </div>
    </PageShell>
  )
}
