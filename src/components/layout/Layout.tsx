import {
  Cloud, Compass, Download, Code2, Heart, Home, Keyboard, LayoutGrid, Library, ListMusic, Moon,
  PartyPopper, Plus, Radio, Search, Settings, ShieldCheck, Sparkles, WifiOff, Wrench, X,
} from 'lucide-react'
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../store/auth'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { useUi } from '../../store/ui'
import { Logo } from '../common/Logo'
import { PlayerBar } from '../player/Player'
import { Toasts } from '../modals/Toasts'
import { preloadRoute } from '../../app/routes'
import { isAdOverlayOpen } from '../../services/adGate'
import { usePwa } from '../../services/pwa'
import { isAdminUser, startPresence, updatePresencePage } from '../../services/admin'
import { useSiteConfig } from '../../store/siteConfig'
import { countLabel, safeDecode } from '../../utils/format'
import { COLLECTIONS } from '../../services/api/saavn'
import { cvRow } from '../cards/renderHelpers'

const YEAR = new Date().getFullYear()

// Auth/Settings are heavy and rarely the first interaction: split them
// out of the entry chunk and only mount after first open (kept mounted
// afterwards so their exit animations still play).
const AuthModal = lazy(() =>
  import('../modals/AuthModal').then((m) => ({ default: m.AuthModal })),
)
const SettingsModal = lazy(() =>
  import('../modals/SettingsModal').then((m) => ({ default: m.SettingsModal })),
)
// Full player + queue (framer-motion, lyrics) and the general modals
// are split out of the entry chunk and mounted on first open, then
// kept mounted so exit animations and player state survive.
const FullPlayer = lazy(() =>
  import('../player/FullPlayer').then((m) => ({ default: m.FullPlayer })),
)
const QueueDrawer = lazy(() =>
  import('../player/FullPlayer').then((m) => ({ default: m.QueueDrawer })),
)
const PlaylistPicker = lazy(() =>
  import('../modals/Modals').then((m) => ({ default: m.PlaylistPicker })),
)
const CreatePlaylistModal = lazy(() =>
  import('../modals/Modals').then((m) => ({ default: m.CreatePlaylistModal })),
)
const ShortcutsModal = lazy(() =>
  import('../modals/Modals').then((m) => ({ default: m.ShortcutsModal })),
)
const AboutModal = lazy(() =>
  import('../modals/Modals').then((m) => ({ default: m.AboutModal })),
)
// Ad overlays are not first-paint UI: keep AdSlot (and its AdSense
// wiring) out of the entry chunk. They mount in parallel with Home
// and register the ad-break handler well before any song ends.
const DailyAdModal = lazy(() =>
  import('../common/AdSlot').then((m) => ({ default: m.DailyAdModal })),
)
const AdBreakOverlay = lazy(() =>
  import('../common/AdSlot').then((m) => ({ default: m.AdBreakOverlay })),
)

const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/explore', label: 'Explore', icon: Compass, end: false },
  { to: '/search', label: 'Search', icon: Search, end: false },
  { to: '/vibe', label: 'Discover Your Vibe', icon: Sparkles, end: false },
  { to: '/features', label: 'Features', icon: LayoutGrid, end: false },
  { to: '/library', label: 'Library', icon: Library, end: false },
]

/** Mobile bottom nav: Features takes the Vibe slot (Vibe stays in the
 *  sidebar, footer and Features page). Party Mode lives once, under
 *  Features in the sidebar menu — no duplicate Party entry. */
const NAV_MOBILE = NAV.filter((n) => n.to !== '/vibe')

/** New-feature shortcuts under Features in the sidebar menu. */
const FEATURE_LINKS = [
  { to: '/features?section=ai-dj', label: 'AI DJ', icon: Sparkles },
  { to: '/features?section=party', label: 'Listen Together', icon: PartyPopper },
  { to: '/features?section=sleep', label: 'Sleep Timer', icon: Moon },
  { to: '/features?section=radio', label: 'Song Radio', icon: Radio },
]

/**
 * True at sidebar widths (md+). The sidebar and the mobile bottom nav /
 * header controls are rendered mutually exclusively — never both in the
 * DOM with one CSS-hidden — so the navigation tree exists exactly once
 * at every viewport (no duplicate Home/Explore/Download nodes).
 */
function useIsDesktop() {
  const [desktop, setDesktop] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const onChange = () => setDesktop(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return desktop
}

function useKeyboardShortcuts() {
  const navigate = useNavigate()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Full-screen ad card open: shortcuts must not drive the
      // player (or navigate) underneath the modal overlay.
      if (isAdOverlayOpen()) return
      const target = e.target as HTMLElement
      const typing =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      // Space/arrows belong to the focused control (button, link, slider…)
      // when there is one — only act as player shortcuts from plain page focus.
      const interactive = !!target.closest(
        'button, a, select, [role="slider"], [role="menu"], [role="dialog"]',
      )
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        navigate('/search')
        setTimeout(() => document.getElementById('vibeify-search')?.focus(), 60)
        return
      }
      if (typing || interactive) return
      if (e.key === '?') {
        useUi.getState().setShortcutsOpen(true)
        return
      }
      const p = usePlayer.getState()
      if (e.code === 'Space') {
        e.preventDefault()
        void p.toggle()
      } else if (e.key === 'ArrowRight') p.seek(p.progress + 10)
      else if (e.key === 'ArrowLeft') p.seek(Math.max(0, p.progress - 10))
      else if (e.key === 'ArrowUp') {
        e.preventDefault()
        p.setVolume(Math.min(1, p.volume + 0.1))
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        p.setVolume(Math.max(0, p.volume - 0.1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])
}

/**
 * Sidebar playlist list (up to 100 entries) with its own store
 * subscriptions, memoized so shell re-renders (auth, modals, player
 * presence) never re-render it, and playlist/like changes never
 * re-render the shell or the routed page.
 */
const SidebarPlaylists = memo(function SidebarPlaylists() {
  const playlists = useLibrary((s) => s.playlists)
  const likedCount = useLibrary((s) => s.liked.length)
  return (
    <div className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1">
    <Link
      to="/library"
      className="flex min-h-[48px] items-center gap-3 rounded-xl px-2.5 transition hover:bg-white/[0.04]"
    >
      <span className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-cobalt text-cream">
        <Heart size={17} className="fill-current" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-cream">Liked Songs</span>
        <span className="text-[12px] text-fog">{countLabel(likedCount, 'song')}</span>
      </span>
    </Link>
    {playlists.map((p) => (
      <Link
        key={p.id}
        to={`/playlist/${p.id}`}
        style={cvRow}
        className="flex min-h-[48px] items-center gap-3 rounded-xl px-2.5 transition hover:bg-white/[0.04]"
      >
        <span className="grid h-10 w-10 flex-none place-items-center overflow-hidden rounded-lg bg-panel text-fog">
          {p.tracks[0]?.artwork ? (
            <img src={p.tracks[0].artwork} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
          ) : (
            <ListMusic size={17} />
          )}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-semibold text-cream">{p.name}</span>
          <span className="text-[12px] text-fog">{countLabel(p.tracks.length, 'song')}</span>
        </span>
      </Link>
    ))}
    {!playlists.length && (
      <p className="px-2.5 py-3 text-[13px] leading-relaxed text-fog">
        Create a playlist and make it yours.
      </p>
    )}
    </div>
  )
})

/**
 * Routed page, memoised: shell state changes (player appearing,
 * install banner, modals) must never re-render the page under the
 * shell. Outlet still updates on route changes via router context.
 * Without this, first play (hasPlayer flip) re-rendered all of Home.
 */
const MemoOutlet = memo(function MemoOutlet() {
  return <Outlet />
})

/** Bottom clearance spacer; own subscription so player presence
 *  never re-renders Layout/Home. Height change is at the very
 *  bottom of the scroll content, so scroll position is preserved. */
const PlayerSpacer = memo(function PlayerSpacer() {
  const hasPlayer = usePlayer((s) => !!s.current)
  return (
    <div
      aria-hidden="true"
      className={
        hasPlayer
          ? 'h-[calc(11.5rem+env(safe-area-inset-bottom))] md:h-16'
          : 'h-[calc(6.5rem+env(safe-area-inset-bottom))] md:h-16'
      }
    />
  )
})

/** Lazy full-player/queue mount; own expanded/queueOpen
 *  subscriptions so expanding the player never re-renders Home. */
const LazyPlayerMount = memo(function LazyPlayerMount() {
  const playerExpanded = usePlayer((s) => s.expanded)
  const queueOpen = usePlayer((s) => s.queueOpen)
  const [everOpened, setEverOpened] = useState(false)
  if ((playerExpanded || queueOpen) && !everOpened) setEverOpened(true)
  if (!everOpened) return null
  return (
    <Suspense fallback={null}>
      <FullPlayer />
      <QueueDrawer />
    </Suspense>
  )
})

export function Layout() {
  useKeyboardShortcuts()
  const isDesktop = useIsDesktop()
  const authUser = useAuth((s) => s.user)
  const cachedUser = useAuth((s) => s.cachedUser)
  const sessionLikely = useAuth((s) => s.sessionLikely)
  const initAuth = useAuth((s) => s.init)
  const setAuthOpen = useUi((s) => s.setAuthOpen)
  useEffect(() => {
    initAuth()
  }, [initAuth])
  const [offline, setOffline] = useState(() => navigator.onLine === false)
  useEffect(() => {
    const toast = useUi.getState().toast
    const onOffline = () => setOffline(true)
    const onOnline = () => { setOffline(false); toast('Back online') }
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [])
  const location = useLocation()
  // Name-only selector for the route title: subscribing to the whole
  // playlists array + liked count re-rendered the entire shell (and
  // the routed page under it) on every playlist/like change. The
  // sidebar list itself lives in SidebarPlaylists with its own
  // subscriptions, so it alone updates.
  const routePlaylistName = useLibrary((s) =>
    location.pathname.startsWith('/playlist/')
      ? s.playlists.find((p) => p.id === safeDecode(location.pathname.slice('/playlist/'.length)))?.name
      : undefined,
  )
  const setCreateOpen = useUi((s) => s.setCreatePlaylistOpen)
  const setSettingsOpen = useUi((s) => s.setSettingsOpen)
  const authOpen = useUi((s) => s.authOpen)
  const settingsOpen = useUi((s) => s.settingsOpen)
  const [authEverOpened, setAuthEverOpened] = useState(false)
  const [settingsEverOpened, setSettingsEverOpened] = useState(false)
  const playlistPickerOpen = useUi((s) => !!s.playlistPickerTrack)
  const createPlaylistOpen = useUi((s) => s.createPlaylistOpen)
  const shortcutsOpen = useUi((s) => s.shortcutsOpen)
  const aboutOpen = useUi((s) => s.aboutOpen)
  const [modalsEverOpened, setModalsEverOpened] = useState(false)
  // Latch during render (React's adjust-state pattern): first open mounts
  // the lazy chunk; it stays mounted after for exit animations.
  if (authOpen && !authEverOpened) setAuthEverOpened(true)
  if (settingsOpen && !settingsEverOpened) setSettingsEverOpened(true)
  if (
    (playlistPickerOpen || createPlaylistOpen || shortcutsOpen || aboutOpen) &&
    !modalsEverOpened
  ) setModalsEverOpened(true)
  const installEvent = usePwa((s) => s.installEvent)
  const promptInstall = usePwa((s) => s.promptInstall)
  const installDismissed = usePwa((s) => s.installDismissed)
  const dismissInstall = usePwa((s) => s.dismissInstall)
  const pwaInstalled = usePwa((s) => s.installed)
  // Install prompt after ~40s of engagement only. It used to appear
  // the moment the first song played, popping a banner over the page
  // and re-rendering the shell — part of the "page refreshes on play"
  // complaint. iOS Safari has no beforeinstallprompt, so it gets an
  // Add-to-Home-Screen hint instead.
  const [timerReady, setTimerReady] = useState(false)
  const installReady = timerReady
  useEffect(() => {
    const t = setTimeout(() => setTimerReady(true), 40000)
    return () => clearTimeout(t)
  }, [])
  const isIosSafari =
    typeof navigator !== 'undefined' &&
    /iphone|ipad|ipod/i.test(navigator.userAgent) &&
    !/crios|fxios|edgios/i.test(navigator.userAgent)
  const showInstallBanner =
    installReady && !installDismissed && !pwaInstalled && (!!installEvent || isIosSafari)
  const navigate = useNavigate()
  // Admin killer switch (RTDB config): siteEnabled=false shows the
  // maintenance screen to everyone except the verified admin.
  const siteEnabled = useSiteConfig((s) => s.siteEnabled)
  const initSiteConfig = useSiteConfig((s) => s.init)
  const authLoading = useAuth((s) => s.loading)
  const isAdmin = isAdminUser(authUser)
  // While Firebase restores the session after a refresh, show the last
  // known profile (or a skeleton) instead of flashing "Log in".
  // Display only: admin/download/sync still wait for the verified user.
  const displayUser = authUser ?? (authLoading ? cachedUser : null)
  const authResolving = authLoading && !authUser && sessionLikely
  const maintenance =
    !siteEnabled && !isAdmin && !(authResolving && isAdminUser(cachedUser))
  useEffect(() => {
    initSiteConfig()
  }, [initSiteConfig])
  // Guest auth init is deferred to idle; these surfaces need the real
  // auth state immediately (sign-in, admin gate, maintenance login).
  const initAuthNow = useAuth((s) => s.initNow)
  useEffect(() => {
    if (authOpen || settingsOpen || location.pathname === '/admin' || !siteEnabled) initAuthNow()
  }, [authOpen, settingsOpen, location.pathname, siteEnabled, initAuthNow])
  // Let toasts stack above the install banner instead of overlapping.
  const setInstallBannerVisible = useUi((s) => s.setInstallBannerVisible)
  useEffect(() => {
    setInstallBannerVisible(showInstallBanner && !maintenance)
    return () => setInstallBannerVisible(false)
  }, [showInstallBanner, maintenance, setInstallBannerVisible])
  useEffect(() => {
    // Killer switch flipped while music plays: stop playback for
    // non-admin listeners (admin keeps full access).
    if (maintenance && usePlayer.getState().playing) {
      void usePlayer.getState().toggle()
    }
  }, [maintenance])

  // Scroll restoration per route: remember where each page was left and
  // return there; first visit to a page starts at the top.
  const scrollPositions = useRef(new Map<string, number>())
  const prevPath = useRef(location.pathname)
  useEffect(() => {
    const main = document.getElementById('main-scroll')
    if (!main) return
    scrollPositions.current.set(prevPath.current, main.scrollTop)
    prevPath.current = location.pathname
    main.scrollTo({ top: scrollPositions.current.get(location.pathname) || 0 })
  }, [location.pathname])

  // Per-route title + description (SEO / tab / share polish).
  // /track/* owns its own title/meta (song name) — Layout must not
  // overwrite it (parent effects run after child effects).
  const routeMeta = useMemo(() => {
    const path = location.pathname
    if (path.startsWith('/track/')) return null
    const seg = (prefix: string) => safeDecode(path.slice(prefix.length))
    const titles: Record<string, [string, string]> = {
      '/': ['VIBEIFY — Feel the Music | Free Music Streaming, Lyrics & Playlists', 'Vibeify is a free music streaming web app — Bollywood, Punjabi and English songs in HD with synced lyrics, smart recommendations and playlists.'],
      '/explore': ['Explore · VIBEIFY', 'Trending, moods and new releases on VIBEIFY.'],
      '/search': ['Search · VIBEIFY', 'Search songs, albums and artists on VIBEIFY.'],
      '/vibe': ['Discover Your Vibe · VIBEIFY', 'Pick a mood and let VIBEIFY play it.'],
      '/library': ['Your Library · VIBEIFY', 'Liked songs, playlists and listening history.'],
      '/party': ['Party Mode · VIBEIFY', 'Start a party, share the link, and let friends add songs and vote in the live queue.'],
      '/features': ['Features · VIBEIFY', 'AI DJ mood mixes, Party Mode live queue, sleep timer, song radio, crossfade, offline downloads and Wrapped.'],
      '/admin': ['Admin · VIBEIFY', 'VIBEIFY admin dashboard.'],
    }
    const known =
      path in titles ||
      ['/artist/', '/album/', '/playlist/', '/collection/', '/party/'].some((p) => path.startsWith(p))
    let [title, desc] = titles[path] ?? [
      'Page not found · VIBEIFY',
      'This page does not exist on VIBEIFY.',
    ]
    if (path.startsWith('/artist/')) { const n = seg('/artist/'); title = `${n} · VIBEIFY`; desc = `Listen to ${n} on VIBEIFY — top songs and albums.` }
    if (path.startsWith('/album/')) { const n = seg('/album/'); title = `${n} · VIBEIFY`; desc = `Listen to the album ${n} on VIBEIFY.` }
    if (path.startsWith('/playlist/')) {
      title = routePlaylistName ? `${routePlaylistName} · VIBEIFY` : 'Playlist · VIBEIFY'
      desc = 'Your playlist on VIBEIFY.'
    }
    if (path.startsWith('/party/')) { title = 'Join the party · VIBEIFY'; desc = 'Add songs and vote in this VIBEIFY party live queue.' }
    if (path.startsWith('/collection/')) {
      const slug = seg('/collection/')
      const name = COLLECTIONS[slug]?.title ?? slug.replace(/-/g, ' ')
      title = `${name} · VIBEIFY`
      desc = COLLECTIONS[slug]?.blurb ?? `${name} collection on VIBEIFY.`
    }
    const noindex =
      !known || path === '/library' || path === '/admin' || path.startsWith('/playlist/') || path.startsWith('/party/')
    return { title, desc, noindex }
  }, [location.pathname, routePlaylistName])
  useEffect(() => {
    if (!routeMeta) return
    document.title = routeMeta.title
    const setMeta = (sel: string, value: string) =>
      document.querySelector(sel)?.setAttribute('content', value)
    setMeta('meta[name="description"]', routeMeta.desc)
    setMeta('meta[property="og:title"]', routeMeta.title)
    setMeta('meta[property="og:description"]', routeMeta.desc)
    setMeta('meta[name="twitter:title"]', routeMeta.title)
    setMeta('meta[name="twitter:description"]', routeMeta.desc)
    // Private/personal screens should not be indexed if a hash URL is shared.
    setMeta(
      'meta[name="robots"]',
      routeMeta.noindex
        ? 'noindex, nofollow'
        : 'index, follow, max-image-preview:large, max-snippet:-1',
    )
  }, [routeMeta])

  // Presence for admin dashboard (guests too; heartbeat in service).
  useEffect(() => {
    startPresence(location.pathname)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    updatePresencePage(location.pathname)
  }, [location.pathname])

  if (maintenance) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center bg-ink px-6 text-center text-cream">
        <Logo />
        <span className="mt-10 grid h-16 w-16 place-items-center rounded-full bg-cobalt/[0.18] text-cobalt-bright ring-1 ring-cobalt/40">
          <Wrench size={26} />
        </span>
        <h1 className="mt-6 font-display text-[30px] font-semibold leading-tight sm:text-[36px]">
          VIBEIFY is under maintenance
        </h1>
        <p className="mt-3 max-w-md text-[14px] leading-relaxed text-fog">
          We are working on something. Please come back shortly — the music will be back soon.
        </p>
        {!authUser && !authLoading && (
          <button
            onClick={() => setAuthOpen(true)}
            className="btn-glass mt-8 flex min-h-[44px] items-center rounded-full px-5 text-[13px] font-semibold text-cream"
          >
            Admin login
          </button>
        )}
        <Suspense fallback={null}>{authEverOpened && <AuthModal />}</Suspense>
        <Toasts />
      </div>
    )
  }

  return (
    <div className="flex h-dvh flex-col bg-ink text-cream">
      <span role="status" aria-live="polite" className="sr-only">
        {routeMeta?.title ?? ''}
      </span>
      <a href="#main-scroll" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('main-scroll')?.focus() }}>
        Skip to content
      </a>
      {!siteEnabled && isAdmin && (
        <div role="status" className="flex flex-none items-center justify-center gap-2 bg-red-600 px-4 py-2 text-center text-[12px] font-bold text-white">
          Website is OFF for listeners — maintenance screen is live. Only you, the admin, can see the website.
        </div>
      )}
      {offline && (
        <div role="status" className="offline-banner flex flex-none items-center justify-center gap-2 bg-cobalt px-4 py-2 text-center text-[12px] font-semibold text-cream">
          <WifiOff size={14} /> You are offline — cached music and your library still work.
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {/* Desktop / tablet sidebar — the single primary navigation
            tree. Rendered only at md+; mobile gets the bottom nav
            below instead, never both. */}
        {isDesktop && (
        <aside
          className="sidebar-shell no-scrollbar flex w-[212px] flex-none flex-col overflow-y-auto border-r border-line bg-ink px-4 pb-6 pt-6 lg:w-[264px] lg:px-5"
        >
          <Logo />

          <nav className="sidebar-nav mt-10 space-y-1" aria-label="Main">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <div key={to}>
              <NavLink
                to={to}
                end={end}
                title={label}
                onMouseEnter={() => preloadRoute(to)}
                onFocus={() => preloadRoute(to)}
                aria-label={label}
                className={({ isActive }) =>
                  `nav-item flex min-h-[48px] items-center gap-3.5 rounded-xl px-3.5 text-[14px] font-semibold ${
                    isActive
                      ? 'bg-cobalt/[0.18] text-cream shadow-[inset_0_0_0_1px_rgba(74,111,196,0.4)]'
                      : 'text-fog hover:bg-white/[0.04] hover:text-cream'
                  }`
                }
              >
                <Icon size={20} className="flex-none" />
                <span className="leading-tight">{label}</span>
                {to === '/features' && (
                  <span className="ml-auto rounded-full bg-cobalt px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cream">
                    New
                  </span>
                )}
              </NavLink>
              {to === '/features' && (
                <div className="ml-[26px] space-y-0.5 border-l border-line py-1 pl-3">
                  {FEATURE_LINKS.map(({ to: fto, label: flabel, icon: FIcon }) => (
                    <Link
                      key={fto}
                      to={fto}
                      onMouseEnter={() => preloadRoute('/features')}
                      className="flex min-h-[40px] items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-semibold text-fog transition hover:bg-white/[0.04] hover:text-cream"
                    >
                      <FIcon size={15} className="flex-none text-cobalt-bright" />
                      {flabel}
                    </Link>
                  ))}
                </div>
              )}
              </div>
            ))}
            {isAdminUser(authUser) && (
              <NavLink
                to="/admin"
                title="Admin"
                aria-label="Admin"
                className={({ isActive }) =>
                  `nav-item flex min-h-[48px] items-center gap-3.5 rounded-xl px-3.5 text-[14px] font-semibold ${
                    isActive
                      ? 'bg-cobalt/[0.18] text-cream shadow-[inset_0_0_0_1px_rgba(74,111,196,0.4)]'
                      : 'text-cobalt-bright hover:bg-white/[0.04] hover:text-cream'
                  }`
                }
              >
                <ShieldCheck size={20} className="flex-none" />
                <span className="leading-tight">Admin</span>
              </NavLink>
            )}
          </nav>

          <div className="mt-6 flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between px-2">
              <p className="eyebrow">Your Playlists</p>
              <button
                className="icon-btn -my-2 h-11 w-11"
                onClick={() => setCreateOpen(true)}
                aria-label="Create playlist" title="Create playlist"
              >
                <Plus size={17} />
              </button>
            </div>
            <SidebarPlaylists />
            {!navigator.userAgent.includes('VIBEIFY-Android') && (
              <a
                href="/vibeify.apk"
                download="VIBEIFY.apk"
                className="mt-3 flex min-h-[48px] flex-none items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-cream/25 bg-transparent px-3 text-[13px] font-semibold text-cream transition hover:border-cobalt-bright hover:bg-white/[0.04]"
              >
                <Download size={16} /> Download App (APK)
              </a>
            )}
            <button
              onClick={() => setSettingsOpen(true)}
              className="mt-3 flex min-h-[48px] flex-none items-center gap-3 rounded-xl px-3 text-left text-[13px] font-semibold text-fog transition hover:bg-white/[0.04] hover:text-cream"
            >
              <Settings size={17} /> Settings
            </button>
            <button
              onClick={() => setAuthOpen(true)}
              className={`mt-2 flex min-h-[52px] flex-none items-center gap-3 px-3 text-left transition ${
                displayUser || authResolving
                  ? 'rounded-xl border border-line bg-panel hover:border-cobalt-bright'
                  : 'btn-cobalt justify-center rounded-full px-5'
              }`}
              aria-label={displayUser ? 'Your account' : authResolving ? 'Restoring your session' : 'Log in to sync your library'}
            >
              {!displayUser && !authResolving ? (
                <span className="text-[14px] font-bold tracking-wide">Log in</span>
              ) : (
                <>
                  {displayUser?.photoURL ? (
                    <img
                      src={displayUser.photoURL}
                      alt="" width={36} height={36} loading="lazy"
                      referrerPolicy="no-referrer" decoding="async"
                      className="h-9 w-9 flex-none rounded-full object-cover ring-2 ring-cobalt/60"
                    />
                  ) : (
                    <span className={`grid h-9 w-9 flex-none place-items-center rounded-full bg-cobalt text-cream ${authResolving && !displayUser ? 'animate-pulse' : ''}`}>
                      {displayUser ? (
                        <span className="font-display text-[14px] font-bold">
                          {displayUser.displayName.charAt(0).toUpperCase()}
                        </span>
                      ) : null}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    {authResolving && !displayUser ? (
                      <>
                        <span className="block h-3.5 w-24 animate-pulse rounded-full bg-white/[0.08]" />
                        <span className="mt-1.5 block h-2.5 w-16 animate-pulse rounded-full bg-white/[0.06]" />
                      </>
                    ) : (
                      <>
                        <span className="block truncate text-[13px] font-semibold text-cream">
                          {displayUser?.displayName}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-fog">
                          <Cloud size={11} className="text-cobalt-bright" />
                          Library synced
                        </span>
                      </>
                    )}
                  </span>
                </>
              )}
            </button>
            <div className="flex flex-none items-center gap-1 px-2 pt-4">
              <button
                onClick={() => useUi.getState().setAboutOpen(true)}
                className="-my-2 inline-flex min-h-[44px] items-center rounded text-[11px] font-semibold text-fog transition hover:text-cream"
              >
                About
              </button>
              <span className="text-fog/50" aria-hidden="true">·</span>
              <button
                onClick={() => useUi.getState().setShortcutsOpen(true)}
                className="-my-2 flex min-h-[44px] items-center gap-1 rounded text-[11px] font-semibold text-fog transition hover:text-cream"
                title="Keyboard shortcuts (?)"
              >
                <Keyboard size={12} /> Shortcuts
              </button>
              <span className="ml-auto text-[10px] font-semibold tracking-wider text-fog/60">v1.0.0</span>
            </div>
            <p className="flex-none px-2 pt-2 text-[10px] font-semibold tracking-[0.28em] text-fog/70">
              MUSIC HAS A NEW FEELING
            </p>
          </div>
          {/* No player clearance needed: on desktop the player bar is
              in layout flow below this sidebar (see PlayerBar), so the
              sidebar bottom can never hide behind it. */}
        </aside>
        )}

        {/* Main */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="app-header flex min-w-0 flex-none items-center justify-between gap-2 px-4 pb-2 sm:gap-3 sm:px-5 pt-[calc(1.25rem+env(safe-area-inset-top))] md:px-8 md:pt-6">
            {!isDesktop && <div className="min-w-0 shrink max-[380px]:[&_span]:hidden"><Logo /></div>}
            <p className="eyebrow hidden min-w-0 truncate md:block">VIBEIFY · Feel the music</p>
            <button
              onClick={() => {
                navigate('/search')
                setTimeout(() => document.getElementById('vibeify-search')?.focus(), 60)
              }}
              className="hidden flex-none items-center gap-2 rounded-full border border-line bg-panel px-4 py-2.5 text-[13px] text-fog transition hover:border-cobalt-bright hover:text-cream lg:flex"
            >
              <Search size={15} />
              Search songs, artists…
              <kbd className="rounded-md border border-line bg-ink px-1.5 py-0.5 text-[10px] font-semibold">Ctrl K</kbd>
            </button>
            {!isDesktop && isAdminUser(authUser) && (
              <button
                className="grid h-11 w-11 flex-none place-items-center rounded-full border border-cobalt/50 bg-cobalt/[0.15] text-cobalt-bright transition hover:text-cream"
                onClick={() => navigate('/admin')}
                aria-label="Admin dashboard" title="Admin dashboard"
              >
                <ShieldCheck size={19} />
              </button>
            )}
            {!isDesktop && !navigator.userAgent.includes('VIBEIFY-Android') && (
              <a
                href="/vibeify.apk" download="VIBEIFY.apk"
                className="grid h-11 w-11 flex-none place-items-center rounded-full border border-cobalt/50 bg-cobalt/[0.15] text-cobalt-bright"
                aria-label="Download VIBEIFY app" title="Download App"
              >
                <Download size={19} />
              </a>
            )}
            {!isDesktop && (
            <button
              className="grid h-11 w-11 flex-none place-items-center rounded-full border border-line bg-panel text-fog transition hover:border-cobalt-bright hover:text-cream"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings" title="Settings"
            >
              <Settings size={19} />
            </button>
            )}
            {!isDesktop && (
            <button
              className={
                displayUser || authResolving
                  ? 'grid h-11 w-11 flex-none place-items-center rounded-full border border-line bg-panel text-fog transition hover:border-cobalt-bright hover:text-cream'
                  : 'btn-cobalt flex h-11 flex-none items-center rounded-full px-5 text-[14px] font-bold'
              }
              onClick={() => setAuthOpen(true)}
              aria-label={displayUser ? 'Your account' : authResolving ? 'Restoring your session' : 'Log in to sync your library'}
            >
              {displayUser?.photoURL ? (
                <img
                  src={displayUser.photoURL}
                  alt="" width={32} height={32} loading="lazy"
                  referrerPolicy="no-referrer" decoding="async"
                  className="h-8 w-8 rounded-full object-cover ring-2 ring-cobalt/60"
                />
              ) : displayUser ? (
                <span className="grid h-8 w-8 place-items-center rounded-full bg-cobalt font-display text-[13px] font-bold text-cream">
                  {displayUser.displayName.charAt(0).toUpperCase()}
                </span>
              ) : authResolving ? (
                <span className="h-8 w-8 animate-pulse rounded-full bg-white/[0.08]" />
              ) : (
                'Log in'
              )}
            </button>
            )}
          </header>

          <main
            id="main-scroll" tabIndex={-1}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
          >
            {/* Smooth page-enter on every section change (keyed by first
                path segment so artist->artist doesn't remount/flash). */}
            <div key={location.pathname.split('/')[1] || 'home'} className="page-enter">
              <MemoOutlet />
            </div>
            <footer className="mx-5 mt-16 border-t border-line pb-6 pt-8 md:mx-8 md:pt-10">
              <div className="grid gap-6 sm:gap-10 sm:grid-cols-[1.4fr_1fr]">
                <div>
                  <Logo />
                  <p className="mt-4 max-w-sm text-[13px] leading-relaxed text-fog">
                    FEEL THE MUSIC. Music has a new feeling — smart recommendations,
                    synced lyrics and streaming in HD.
                  </p>
                  <p className="mt-3 text-[12px] text-fog/80">
                    Crafted by <span className="font-semibold text-cream">Krishna</span>, BCA student &amp; developer.
                  </p>
                </div>
                <div>
                  <p className="eyebrow">VIBEIFY</p>
                  <ul className="mt-3.5 space-y-2.5">
                    <li><button className="footer-link inline-block py-1.5" onClick={() => useUi.getState().setAboutOpen(true)}>About</button></li>
                    <li><button className="footer-link inline-block py-1.5" onClick={() => useUi.getState().setShortcutsOpen(true)}>Keyboard shortcuts</button></li>
                    <li><button className="footer-link inline-block py-1.5" onClick={() => setSettingsOpen(true)}>Settings</button></li>
                    <li><a className="footer-link inline-block py-1.5" href="/terms/">Terms</a></li>
                    <li><a className="footer-link inline-block py-1.5" href="/privacy/">Privacy Policy</a></li>
                    <li>
                      <a className="footer-link inline-flex items-center gap-1.5 py-1.5" href="https://github.com/vibeify" target="_blank" rel="noopener noreferrer">
                        <Code2 size={14} /> GitHub
                      </a>
                    </li>
                  </ul>
                </div>
              </div>
              <div className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-5 text-[12px] text-fog/70">
                <p>© {YEAR} VIBEIFY · v1.0.0 · Unofficial fan project</p>
                <p className="font-semibold tracking-[0.24em]">MUSIC HAS A NEW FEELING</p>
              </div>
            </footer>
            {/* Clearance spacer for the fixed mobile bars only: bottom
                nav 68px + mini player 70px (+safe-area) needs 138px,
                spacer gives 168px. Desktop player is in flow below the
                content, so only a small breathing gap is needed. */}
            <PlayerSpacer />
          </main>
        </div>
      </div>

      {/* Mobile bottom nav — replaces the sidebar below md, so the
          primary navigation still renders exactly once. */}
      {!isDesktop && (
      <nav
        className="bottom-nav fixed inset-x-0 bottom-0 z-50 border-t border-line bg-ink"
        aria-label="Mobile"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="grid" style={{ gridTemplateColumns: `repeat(${NAV_MOBILE.length}, minmax(0, 1fr))` }}>
          {NAV_MOBILE.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onMouseEnter={() => preloadRoute(to)}
              onFocus={() => preloadRoute(to)}
              className={({ isActive }) =>
                `nav-item flex min-h-[68px] flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                  isActive ? 'text-cobalt-bright' : 'text-fog'
                }`
              }
            >
              <Icon size={21} />
              <span className="w-full truncate px-1 text-center">{label === 'Discover Your Vibe' ? 'Vibe' : label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
      )}

      {showInstallBanner && (
        <div
          role="region"
          aria-label="Install VIBEIFY"
          className={`install-banner fixed inset-x-3 z-[60] mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-cobalt/40 bg-panel/95 p-3 shadow-2xl shadow-black/70 md:left-auto md:right-6 md:mx-0 ${
'bottom-[calc(9.75rem+env(safe-area-inset-bottom))] md:bottom-[7.5rem]'
          }`}
        >
          <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt text-cream">
            <Download size={19} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-bold text-cream">Install VIBEIFY</span>
            <span className="block truncate text-[12px] text-fog">
              {installEvent
                ? 'Full-screen app, faster launch, offline shell.'
                : 'Tap Share, then "Add to Home Screen".'}
            </span>
          </span>
          {installEvent && (
            <button
              onClick={() => void promptInstall()}
              className="btn-primary flex min-h-[44px] flex-none items-center rounded-full px-4 text-[12px] font-bold"
            >
              Install
            </button>
          )}
          <button className="icon-btn h-11 w-11 flex-none" onClick={dismissInstall} aria-label="Dismiss install prompt" title="Not now">
            <X size={16} />
          </button>
        </div>
      )}
      <PlayerBar />
      <LazyPlayerMount />
      <Suspense fallback={null}>
        {modalsEverOpened && (
          <>
            <PlaylistPicker />
            <CreatePlaylistModal />
          </>
        )}
      </Suspense>
      <Suspense fallback={null}>
        <DailyAdModal />
        <AdBreakOverlay />
      </Suspense>
      <Suspense fallback={null}>
        {authEverOpened && <AuthModal />}
        {settingsEverOpened && <SettingsModal />}
      </Suspense>
      <Suspense fallback={null}>
        {modalsEverOpened && (
          <>
            <ShortcutsModal />
            <AboutModal />
          </>
        )}
      </Suspense>
      <Toasts />
    </div>
  )
}
