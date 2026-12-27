import { lazy, Suspense, useEffect } from 'react'
import { HashRouter, Route, Routes } from 'react-router-dom'
import { Layout } from '../components/layout/Layout'
import { preloadRoute, routeLoaders } from './routes'

const loaders = routeLoaders
const Home = lazy(loaders.Home)
const Explore = lazy(loaders.Explore)
const SearchPage = lazy(loaders.SearchPage)
const Vibe = lazy(loaders.Vibe)
const Collection = lazy(loaders.Collection)
const AlbumPage = lazy(loaders.AlbumPage)
const ArtistPage = lazy(loaders.ArtistPage)
const Library = lazy(loaders.Library)
const PlaylistPage = lazy(loaders.PlaylistPage)
const TrackPage = lazy(loaders.TrackPage)
const PartyPage = lazy(loaders.PartyPage)
const FeaturesPage = lazy(loaders.FeaturesPage)
const AdminPage = lazy(loaders.AdminPage)
const NotFound = lazy(loaders.NotFound)

function Loading() {
  return (
    <div className="space-y-4 px-5 pt-4 md:px-8" role="status" aria-label="Loading page">
      <span className="sr-only">Loading…</span>
      <div className="skeleton h-56 rounded-[28px]" />
      <div className="skeleton h-8 w-64 rounded" />
      <div className="flex gap-3.5 overflow-hidden md:gap-4">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="w-[148px] flex-none sm:w-[160px] md:w-[190px]">
            <div className="skeleton aspect-square rounded-2xl" />
            <div className="mt-3 flex h-[24px] items-center"><div className="skeleton h-4 w-3/4 rounded" /></div>
            <div className="flex h-[26px] items-center"><div className="skeleton h-3 w-1/2 rounded" /></div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function App() {
  // No framer-motion MotionConfig here: it pulled the whole motion
  // library into the entry chunk. Lazy surfaces that use framer
  // (full player, modals) honour the in-app Reduce motion setting
  // themselves, and CSS animations honour prefers-reduced-motion.
  // Warm every route chunk shortly after first paint so page changes are
  // instant instead of lingering on the previous page while a chunk loads.
  useEffect(() => {
    // Respect Data Saver / slow connections, and never pre-download the
    // admin chunk for regular listeners.
    const conn = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string }
      }
    ).connection
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return
    // Only the most likely next pages: warming every chunk (Party,
    // Admin-adjacent pages, Track…) competed with artwork/API traffic
    // on phone connections. Hover/focus preload covers the rest.
    // Only the two most likely next pages, well after first paint:
    // warming four route chunks competed with artwork + catalog
    // traffic on phone connections and read as general lag.
    // Hover/focus preload covers Library/Features on intent.
    const warm = () =>
      ['/search', '/explore'].forEach((path, i) =>
        setTimeout(() => preloadRoute(path), i * 1500),
      )
    const idle = window.requestIdleCallback?.bind(window)
    if (idle) {
      const id = idle(warm, { timeout: 6000 })
      return () => window.cancelIdleCallback?.(id)
    }
    const t = setTimeout(warm, 4000)
    return () => clearTimeout(t)
  }, [])
  return (
    <HashRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="explore" element={<Explore />} />
            <Route path="search" element={<SearchPage />} />
            <Route path="vibe" element={<Vibe />} />
            <Route path="collection/:slug" element={<Collection />} />
            <Route path="album/:title" element={<AlbumPage />} />
            <Route path="artist/:name" element={<ArtistPage />} />
            <Route path="library" element={<Library />} />
            <Route path="playlist/:id" element={<PlaylistPage />} />
            <Route path="track/:id" element={<TrackPage />} />
            <Route path="party" element={<PartyPage />} />
            <Route path="party/:code" element={<PartyPage />} />
            <Route path="features" element={<FeaturesPage />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </HashRouter>
  )
}
