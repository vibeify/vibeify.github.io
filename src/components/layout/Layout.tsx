import {
  Cloud, Compass, Download, Heart, Home, Library, ListMusic, Plus, Search,
  Settings, ShieldCheck, Sparkles, User,
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../store/auth'
import { useLibrary } from '../../store/library'
import { usePlayer } from '../../store/player'
import { useUi } from '../../store/ui'
import { Logo } from '../common/Logo'
import { FullPlayer, PlayerBar, QueueDrawer } from '../player/Player'
import { AuthModal } from '../modals/AuthModal'
import { CreatePlaylistModal, PlaylistPicker, ShortcutsModal, Toasts } from '../modals/Modals'
import { SettingsModal } from '../modals/SettingsModal'
import { preloadRoute } from '../../app/routes'
import { usePwa } from '../../services/pwa'
import { isAdminUser, startPresence, updatePresencePage } from '../../services/admin'

const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/explore', label: 'Explore', icon: Compass, end: false },
  { to: '/search', label: 'Search', icon: Search, end: false },
  { to: '/vibe', label: 'Discover Your Vibe', icon: Sparkles, end: false },
  { to: '/library', label: 'Library', icon: Library, end: false },
]

function useKeyboardShortcuts() {
  const navigate = useNavigate()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const typing =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        navigate('/search')
        setTimeout(() => document.getElementById('vibeify-search')?.focus(), 60)
        return
      }
      if (typing) return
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

export function Layout() {
  useKeyboardShortcuts()
  const authUser = useAuth((s) => s.user)
  const initAuth = useAuth((s) => s.init)
  const setAuthOpen = useUi((s) => s.setAuthOpen)
  useEffect(() => {
    initAuth()
  }, [initAuth])
  useEffect(() => {
    const toast = useUi.getState().toast
    const onOffline = () => toast('You are offline — cached music still works')
    const onOnline = () => toast('Back online')
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    if (navigator.onLine === false) onOffline()
    return () => {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [])
  const location = useLocation()
  const playlists = useLibrary((s) => s.playlists)
  const likedCount = useLibrary((s) => s.liked.length)
  const setCreateOpen = useUi((s) => s.setCreatePlaylistOpen)
  const setSettingsOpen = useUi((s) => s.setSettingsOpen)
  const installEvent = usePwa((s) => s.installEvent)
  const promptInstall = usePwa((s) => s.promptInstall)
  const hasPlayer = usePlayer((s) => !!s.current)
  const navigate = useNavigate()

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

  // Presence for admin dashboard (guests too; heartbeat in service).
  useEffect(() => {
    startPresence(location.pathname)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    updatePresencePage(location.pathname)
  }, [location.pathname])

  return (
    <div className="flex h-dvh flex-col bg-ink text-cream">
      <div className="flex min-h-0 flex-1">
        {/* Desktop / tablet sidebar */}
        <aside
          className={`no-scrollbar hidden w-[212px] flex-none flex-col overflow-y-auto border-r border-line bg-ink px-4 pt-6 md:flex lg:w-[264px] lg:px-5 ${
            hasPlayer ? 'pb-32' : 'pb-6'
          }`}
        >
          <Logo />

          <nav className="sidebar-nav mt-10 space-y-1" aria-label="Main">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                title={label}
                onMouseEnter={() => preloadRoute(to)}
                onFocus={() => preloadRoute(to)}
                aria-label={label}
                className={({ isActive }) =>
                  `flex min-h-[48px] items-center gap-3.5 rounded-xl px-3.5 text-[14px] font-semibold transition ${
                    isActive
                      ? 'bg-cobalt/[0.18] text-cream shadow-[inset_0_0_0_1px_rgba(74,111,196,0.4)]'
                      : 'text-fog hover:bg-white/[0.04] hover:text-cream'
                  }`
                }
              >
                <Icon size={20} className="flex-none" />
                <span className="leading-tight">{label}</span>
              </NavLink>
            ))}
            {isAdminUser(authUser) && (
              <NavLink
                to="/admin"
                title="Admin"
                aria-label="Admin"
                className={({ isActive }) =>
                  `flex min-h-[48px] items-center gap-3.5 rounded-xl px-3.5 text-[14px] font-semibold transition ${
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

          <div className="mt-8 hidden min-h-0 flex-1 flex-col lg:flex">
            <div className="flex items-center justify-between px-2">
              <p className="eyebrow">Your Playlists</p>
              <button
                className="icon-btn h-9 w-9"
                onClick={() => setCreateOpen(true)}
                aria-label="Create playlist"
              >
                <Plus size={17} />
              </button>
            </div>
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
                  <span className="text-[12px] text-fog">{likedCount} songs</span>
                </span>
              </Link>
              {playlists.map((p) => (
                <Link
                  key={p.id}
                  to={`/playlist/${p.id}`}
                  className="flex min-h-[48px] items-center gap-3 rounded-xl px-2.5 transition hover:bg-white/[0.04]"
                >
                  <span className="grid h-10 w-10 flex-none place-items-center overflow-hidden rounded-lg bg-panel text-fog">
                    {p.tracks[0]?.artwork ? (
                      <img src={p.tracks[0].artwork} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    ) : (
                      <ListMusic size={17} />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-cream">{p.name}</span>
                    <span className="text-[12px] text-fog">{p.tracks.length} songs</span>
                  </span>
                </Link>
              ))}
              {!playlists.length && (
                <p className="px-2.5 py-3 text-[13px] leading-relaxed text-fog">
                  Create a playlist and make it yours.
                </p>
              )}
            </div>
            {installEvent && (
              <button
                onClick={() => void promptInstall()}
                className="btn-cobalt mt-3 flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-3 text-[13px] font-bold"
              >
                <Download size={16} /> Install VIBEIFY app
              </button>
            )}
            <button
              onClick={() => setSettingsOpen(true)}
              className="mt-3 flex min-h-[48px] items-center gap-3 rounded-xl px-3 text-left text-[13px] font-semibold text-fog transition hover:bg-white/[0.04] hover:text-cream"
            >
              <Settings size={17} /> Settings
            </button>
            <button
              onClick={() => setAuthOpen(true)}
              className="mt-2 flex min-h-[52px] items-center gap-3 rounded-xl border border-line bg-panel px-3 text-left transition hover:border-cobalt-bright"
              aria-label={authUser ? 'Your account' : 'Log in to sync your library'}
            >
              {authUser?.photoURL ? (
                <img
                  src={authUser.photoURL}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 flex-none rounded-full object-cover ring-2 ring-cobalt/60"
                />
              ) : (
                <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-cobalt text-cream">
                  {authUser ? (
                    <span className="font-display text-[14px] font-bold">
                      {authUser.displayName.charAt(0).toUpperCase()}
                    </span>
                  ) : (
                    <User size={16} />
                  )}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-cream">
                  {authUser ? authUser.displayName : 'Log in'}
                </span>
                <span className="flex items-center gap-1 text-[11px] text-fog">
                  <Cloud size={11} className="text-cobalt-bright" />
                  {authUser ? 'Library synced' : 'Sync your library'}
                </span>
              </span>
            </button>
            <p className="px-2 pt-4 text-[10px] font-semibold tracking-[0.28em] text-fog/70">
              MUSIC HAS A NEW FEELING
            </p>
          </div>
        </aside>

        {/* Main */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex flex-none items-center justify-between gap-3 px-5 pb-2 pt-[calc(1.25rem+env(safe-area-inset-top))] md:px-8 md:pt-6">
            <div className="md:hidden"><Logo /></div>
            <p className="eyebrow hidden md:block">VIBEIFY · Feel the music</p>
            <button
              onClick={() => {
                navigate('/search')
                setTimeout(() => document.getElementById('vibeify-search')?.focus(), 60)
              }}
              className="hidden items-center gap-2 rounded-full border border-line bg-panel px-4 py-2.5 text-[13px] text-fog transition hover:border-cobalt-bright hover:text-cream sm:flex"
            >
              <Search size={15} />
              Search songs, artists…
              <kbd className="rounded-md border border-line bg-ink px-1.5 py-0.5 text-[10px] font-semibold">Ctrl K</kbd>
            </button>
            {isAdminUser(authUser) && (
              <button
                className="grid h-11 w-11 flex-none place-items-center rounded-full border border-cobalt/50 bg-cobalt/[0.15] text-cobalt-bright transition hover:text-cream lg:hidden"
                onClick={() => navigate('/admin')}
                aria-label="Admin dashboard"
              >
                <ShieldCheck size={19} />
              </button>
            )}
            <button
              className="grid h-11 w-11 flex-none place-items-center rounded-full border border-line bg-panel text-fog transition hover:border-cobalt-bright hover:text-cream lg:hidden"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
            >
              <Settings size={19} />
            </button>
            <button
              className="grid h-11 w-11 flex-none place-items-center rounded-full border border-line bg-panel text-fog transition hover:border-cobalt-bright hover:text-cream lg:hidden"
              onClick={() => setAuthOpen(true)}
              aria-label={authUser ? 'Your account' : 'Log in to sync your library'}
            >
              {authUser?.photoURL ? (
                <img
                  src={authUser.photoURL}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-full object-cover ring-2 ring-cobalt/60"
                />
              ) : authUser ? (
                <span className="grid h-8 w-8 place-items-center rounded-full bg-cobalt font-display text-[13px] font-bold text-cream">
                  {authUser.displayName.charAt(0).toUpperCase()}
                </span>
              ) : (
                <User size={19} />
              )}
            </button>
          </header>

          <main
            id="main-scroll"
            className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${
              hasPlayer ? 'pb-[calc(10.5rem+env(safe-area-inset-bottom))] md:pb-32' : 'pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-10'
            }`}
          >
            <Outlet />
            <footer className="mx-5 mt-16 border-t border-line pb-4 pt-8 md:mx-8">
              <Logo />
              <p className="mt-4 max-w-md text-[13px] leading-relaxed text-fog">
                FEEL THE MUSIC. Music has a new feeling — streaming in up to 320 kbps
                through Krishna's JioSaavn-compatible API. Unofficial fan project.
              </p>
              <p className="mt-4 text-[12px] text-fog/70">© {new Date().getFullYear()} VIBEIFY</p>
            </footer>
          </main>
        </div>
      </div>

      {/* Mobile bottom nav */}
      <nav
        className="bottom-nav fixed inset-x-0 bottom-0 z-50 border-t border-line bg-ink/95 backdrop-blur-xl md:hidden"
        aria-label="Mobile"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="grid grid-cols-5">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onMouseEnter={() => preloadRoute(to)}
              onFocus={() => preloadRoute(to)}
              className={({ isActive }) =>
                `flex min-h-[68px] flex-col items-center justify-center gap-1 text-[10px] font-semibold transition ${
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

      <PlayerBar />
      <FullPlayer />
      <QueueDrawer />
      <PlaylistPicker />
      <CreatePlaylistModal />
      <AuthModal />
      <SettingsModal />
      <ShortcutsModal />
      <Toasts />
    </div>
  )
}
