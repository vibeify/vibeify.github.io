/** Lazy route loaders, shared by App (rendering) and Layout (hover preload). */
import { resilientLoader } from '../utils/chunkRecovery'
const rawLoaders = {
  Home: () => import('../pages/Home'),
  Explore: () => import('../pages/Explore'),
  SearchPage: () => import('../pages/Search'),
  Vibe: () => import('../pages/Vibe'),
  Collection: () => import('../pages/Collection'),
  AlbumPage: () => import('../pages/Album'),
  ArtistPage: () => import('../pages/Artist'),
  Library: () => import('../pages/Library'),
  PlaylistPage: () => import('../pages/Playlist'),
  TrackPage: () => import('../pages/Track'),
  PartyPage: () => import('../pages/Party'),
  FeaturesPage: () => import('../pages/Features'),
  AdminPage: () => import('../pages/Admin'),
  NotFound: () => import('../pages/NotFound'),
}

/** Render loaders: retry + guarded auto-reload on stale chunks. */
export const routeLoaders = Object.fromEntries(
  Object.entries(rawLoaders).map(([k, load]) => [k, resilientLoader(load)]),
) as typeof rawLoaders

const byPath: Record<string, () => Promise<unknown>> = {
  '/': rawLoaders.Home,
  '/explore': rawLoaders.Explore,
  '/search': rawLoaders.SearchPage,
  '/vibe': rawLoaders.Vibe,
  '/library': rawLoaders.Library,
  '/party': rawLoaders.PartyPage,
  '/features': rawLoaders.FeaturesPage,
}

/** Preload a route chunk on nav hover/focus so the click feels instant. */
export function preloadRoute(path: string) {
  const load = byPath[path]
  if (load) void load().catch(() => {})
}
