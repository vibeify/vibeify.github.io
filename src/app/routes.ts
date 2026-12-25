/** Lazy route loaders, shared by App (rendering) and Layout (hover preload). */
export const routeLoaders = {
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

const byPath: Record<string, () => Promise<unknown>> = {
  '/': routeLoaders.Home,
  '/explore': routeLoaders.Explore,
  '/search': routeLoaders.SearchPage,
  '/vibe': routeLoaders.Vibe,
  '/library': routeLoaders.Library,
  '/party': routeLoaders.PartyPage,
  '/features': routeLoaders.FeaturesPage,
}

/** Preload a route chunk on nav hover/focus so the click feels instant. */
export function preloadRoute(path: string) {
  const load = byPath[path]
  if (load) void load().catch(() => {})
}
