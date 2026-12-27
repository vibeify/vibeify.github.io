import { AnimatePresence, motion } from 'framer-motion'
import { BadgeCheck, Cloud, Download, Eye, EyeOff, Loader2, LogOut, MailWarning, Pencil, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { friendlyAuthError, useAuth } from '../../store/auth'
import { useLibrary } from '../../store/library'
import { useSettings } from '../../store/settings'
import { useStats } from '../../store/stats'
import { useUi } from '../../store/ui'
import { exportUserData } from '../../services/playlistIO'
import { ConfirmModal } from './Modals'
import { LogoMark } from '../common/Logo'
import { useModalFocus } from '../../hooks/useModalFocus'

const inputCls =
  'h-[52px] w-full rounded-full border border-line bg-ink px-5 text-[15px] text-cream placeholder:text-fog/70 outline-none transition focus:border-cobalt-bright'


/** Official multicolor Google "G" mark. */
function GoogleG({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z" />
      <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z" />
      <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z" />
      <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571l6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z" />
    </svg>
  )
}

export function AuthModal() {
  const open = useUi((s) => s.authOpen)
  const setOpen = useUi((s) => s.setAuthOpen)
  const toast = useUi((s) => s.toast)
  const {
    user, busy, googleBusy, signIn, signInWithGoogle, prepareGoogleSignIn, register, logout,
    resetPassword, resendVerification, refreshUser, updateDisplayName, deleteAccount,
  } = useAuth()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editingName, setEditingName] = useState(false)
  const [newName, setNewName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showDeletePassword, setShowDeletePassword] = useState(false)

  const close = () => {
    setError('')
    setNotice('')
    setPassword('')
    setDeletePassword('')
    setShowPassword(false)
    setShowDeletePassword(false)
    setEditingName(false)
    setOpen(false)
  }

  const forgot = async () => {
    setError('')
    setNotice('')
    try {
      await resetPassword(email)
      setNotice(`Password reset link sent to ${email.trim()} — check your inbox (and spam).`)
    } catch (err) {
      setError(friendlyAuthError(err))
    }
  }

  const exportData = () => {
    const lib = useLibrary.getState()
    const stats = useStats.getState()
    const settings = useSettings.getState()
    exportUserData({
      account: user ? { email: user.email, displayName: user.displayName, provider: user.provider } : null,
      library: {
        liked: lib.liked, playlists: lib.playlists, followedArtists: lib.followedArtists,
        savedAlbums: lib.savedAlbums, recent: lib.recent, searchHistory: lib.searchHistory,
      },
      stats: { totalPlays: stats.totalPlays, totalSeconds: stats.totalSeconds, byTrack: stats.byTrack, byArtist: stats.byArtist, byDay: stats.byDay },
      settings: {
        autoplaySimilar: settings.autoplaySimilar, crossfadeSec: settings.crossfadeSec, gapless: settings.gapless,
        speed: settings.speed, audioQuality: settings.audioQuality,
        accentTheme: settings.accentTheme, lyricsFlashStyle: settings.lyricsFlashStyle,
      },
    })
    toast('Your data exported as JSON')
  }

  // Preload GIS while the modal is open so the Google click stays
  // inside the user-gesture window (no first-load lag for guests).
  useEffect(() => {
    if (open && !user) prepareGoogleSignIn()
  }, [open, user, prepareGoogleSignIn])

  const panelRef = useModalFocus<HTMLDivElement>(open, close)
  const reduceMotion =
    typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true'

  const google = async () => {
    setError('')
    try {
      const flow = await signInWithGoogle()
      // Redirect flow navigates to Google and back; init toasts on return.
      if (flow === 'popup') {
        toast('Welcome to VIBEIFY \u2014 your library now syncs to the cloud')
        close()
      }
    } catch (err) {
      setError(friendlyAuthError(err))
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      if (mode === 'register') {
        await register(name, email, password)
        toast('Welcome to VIBEIFY — verification email sent, library syncs to the cloud')
      } else {
        await signIn(email, password)
        toast('Welcome back — library synced')
      }
      close()
    } catch (err) {
      setError(friendlyAuthError(err))
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: 'easeOut' }}
          className="modal-backdrop fixed inset-0 z-[90] grid place-items-end bg-black/70 backdrop-blur-sm sm:place-items-center sm:p-4"
          onClick={close}
          role="dialog"
          aria-modal="true"
          aria-label={user ? 'Your account' : mode === 'login' ? 'Log in' : 'Create account'}
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            initial={reduceMotion ? { opacity: 0 } : { y: 44, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.15 } }
                : { y: 28, opacity: 0, scale: 0.985, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } }
            }
            transition={
              reduceMotion
                ? { duration: 0.18, ease: 'easeOut' }
                : { type: 'spring', damping: 30, stiffness: 340, mass: 0.9 }
            }
            className="modal-panel modal-scroll max-h-[calc(100dvh-0.5rem)] w-full max-w-md overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl border border-line bg-panel px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-4 sm:max-h-[calc(100dvh-2rem)] sm:rounded-3xl sm:px-7 sm:pt-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" aria-hidden="true" />
            <div className="mb-5 flex items-start justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex-none p-0.5"><LogoMark /></span>
                <div>
                  <h3 className="font-display text-[22px] font-semibold leading-none text-cream">
                    {user ? 'Your account' : mode === 'login' ? 'Welcome back' : 'Join VIBEIFY'}
                  </h3>
                  <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-fog">
                    <Cloud size={13} className="text-cobalt-bright" />
                    {user
                      ? 'Library synced with Firebase'
                      : 'Sync liked songs & playlists everywhere'}
                  </p>
                </div>
              </div>
              <button className="icon-btn h-11 w-11 flex-none" onClick={close} aria-label="Close" title="Close">
                <X size={19} />
              </button>
            </div>

            {user ? (
              <div>
                <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-ink p-4">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-12 w-12 flex-none rounded-full object-cover ring-2 ring-cobalt/60"
                    />
                  ) : (
                    <span className="grid h-12 w-12 flex-none place-items-center rounded-full bg-cobalt font-display text-[18px] font-bold text-cream">
                      {user.displayName.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 truncate text-[15px] font-semibold text-cream">
                      <span className="truncate">{user.displayName}</span>
                      {user.emailVerified && <BadgeCheck size={15} className="flex-none text-cobalt-bright" aria-label="Email verified" />}
                    </span>
                    <span className="block truncate text-[13px] text-fog">{user.email}</span>
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-fog/80">
                      {user.provider === 'google' ? 'Google account' : 'Email account'}
                    </span>
                  </span>
                  <button
                    className="icon-btn h-11 w-11"
                    aria-label="Edit display name" title="Edit display name"
                    onClick={() => { setNewName(user.displayName); setEditingName((v) => !v) }}
                  >
                    <Pencil size={16} />
                  </button>
                </div>
                {editingName && (
                  <form
                    className="mt-3 flex gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      try {
                        await updateDisplayName(newName)
                        toast('Name updated')
                        setEditingName(false)
                      } catch (err) {
                        toast(friendlyAuthError(err))
                      }
                    }}
                  >
                    <input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      maxLength={60}
                      required
                      aria-label="Display name"
                      className={inputCls}
                    />
                    <button type="submit" className="btn-cobalt flex-none rounded-xl px-4 text-sm font-bold">Save</button>
                  </form>
                )}
                {!user.emailVerified && (
                  <div className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
                    <p className="flex items-start gap-2 text-[13px] leading-relaxed text-amber-100">
                      <MailWarning size={16} className="mt-0.5 flex-none" />
                      Your email is not verified yet. Verify it to secure account recovery.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        className="btn-cobalt min-h-[44px] rounded-full px-4 text-[13px] font-bold"
                        onClick={async () => {
                          try {
                            await resendVerification()
                            toast('Verification email sent — check your inbox')
                          } catch (err) {
                            toast(friendlyAuthError(err))
                          }
                        }}
                      >
                        Resend verification email
                      </button>
                      <button
                        className="min-h-[44px] rounded-full border border-line px-4 text-[13px] font-bold text-cream"
                        onClick={async () => {
                          await refreshUser()
                          toast(useAuth.getState().user?.emailVerified ? 'Email verified' : 'Not verified yet — open the link in your email first')
                        }}
                      >
                        I verified — refresh
                      </button>
                    </div>
                  </div>
                )}
                {error && (
                  <p className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-[13px] leading-relaxed text-red-200" role="alert">{error}</p>
                )}
                <button
                  className="mt-4 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full border border-line text-sm font-bold text-cream transition hover:border-cobalt-bright"
                  onClick={exportData}
                >
                  <Download size={17} /> Export my data
                </button>
                <button
                  className="mt-3 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full border border-line text-sm font-bold text-cream transition hover:border-cobalt-bright"
                  onClick={async () => {
                    await logout()
                    toast('Logged out — library stays on this device')
                    close()
                  }}
                >
                  <LogOut size={17} /> Log out
                </button>
                <button
                  className="mt-3 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full text-sm font-bold text-[#e08a7a] transition hover:bg-[#b3402f]/10"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={16} /> Delete account
                </button>
                <ConfirmModal
                  open={confirmDelete}
                  title="Delete your account?"
                  message={
                    user.provider === 'google'
                      ? 'Your VIBEIFY account and cloud library will be permanently deleted. You will confirm with Google. Music saved on this device stays.'
                      : 'Your VIBEIFY account and cloud library will be permanently deleted. Enter your password to confirm. Music saved on this device stays.'
                  }
                  confirmLabel="Delete account"
                  onClose={() => { setConfirmDelete(false); setDeletePassword('') }}
                  onConfirm={() => {
                    void (async () => {
                      setError('')
                      try {
                        await deleteAccount(user.provider === 'email' ? deletePassword : undefined)
                        toast('Account deleted')
                        setConfirmDelete(false)
                        close()
                      } catch (err) {
                        setConfirmDelete(false)
                        setError(friendlyAuthError(err))
                      } finally {
                        setDeletePassword('')
                      }
                    })()
                  }}
                >
                  {user.provider === 'email' && (
                    <div className="relative mt-4">
                      <input
                        type={showDeletePassword ? 'text' : 'password'}
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                        placeholder="Current password"
                        autoComplete="current-password"
                        aria-label="Current password"
                        className={`${inputCls} pr-14`}
                      />
                      <button type="button" onClick={() => setShowDeletePassword((v) => !v)} aria-label={showDeletePassword ? 'Hide password' : 'Show password'} aria-pressed={showDeletePassword} title={showDeletePassword ? 'Hide password' : 'Show password'} className="icon-btn absolute right-1.5 top-1/2 h-11 w-11 -translate-y-1/2">
                        {showDeletePassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  )}
                </ConfirmModal>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={google}
                  disabled={googleBusy || busy}
                  aria-label="Continue with Google" title="Continue with Google"
                  className="btn-google flex min-h-[52px] w-full items-center justify-center gap-3 rounded-full border border-black/10 bg-white text-[15px] font-semibold text-[#1f1f1f] shadow-sm transition disabled:opacity-60"
                >
                  {googleBusy ? (
                    <Loader2 size={20} className="animate-spin text-cobalt" />
                  ) : (
                    <GoogleG size={21} />
                  )}
                  {googleBusy ? 'Connecting\u2026' : 'Continue with Google'}
                </button>
                <p className="mt-2.5 text-center text-[12px] text-fog">
                  New here? Google creates your account automatically.
                </p>
                <div className="my-5 flex items-center gap-3" aria-hidden="true">
                  <span className="h-px flex-1 bg-line" />
                  <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fog">
                    or with email
                  </span>
                  <span className="h-px flex-1 bg-line" />
                </div>
                {error && (
                  <p className="mb-4 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-[13px] leading-relaxed text-red-200" role="alert">
                    {error}
                  </p>
                )}
                {notice && (
                  <p className="mb-4 rounded-xl border border-cobalt/40 bg-cobalt/10 px-4 py-3 text-[13px] leading-relaxed text-cream" role="status">
                    {notice}
                  </p>
                )}
                <div className="mb-5 grid grid-cols-2 gap-1 rounded-full border border-line bg-ink p-1" role="tablist">
                  {(['login', 'register'] as const).map((m) => (
                    <button
                      key={m}
                      role="tab"
                      aria-selected={mode === m}
                      onClick={() => {
                        setMode(m)
                        setError('')
                        setShowPassword(false)
                      }}
                      className={`min-h-[44px] rounded-full text-sm font-bold transition ${
                        mode === m ? 'bg-cobalt text-cream' : 'text-fog hover:text-cream'
                      }`}
                    >
                      {m === 'login' ? 'Log in' : 'Sign up'}
                    </button>
                  ))}
                </div>
                <form className="space-y-3" onSubmit={submit}>
                  {mode === 'register' && (
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      autoComplete="name"
                      maxLength={60}
                      className={inputCls}
                      aria-label="Your name"
                    />
                  )}
                  <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                    className={inputCls}
                    aria-label="Email"
                  />
                  <div className="relative">
                    <input
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      required
                      minLength={6}
                      maxLength={128}
                      className={`${inputCls} pr-14`}
                      aria-label="Password"
                    />
                    <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} title={showPassword ? 'Hide password' : 'Show password'} className="icon-btn absolute right-1.5 top-1/2 h-11 w-11 -translate-y-1/2">
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {mode === 'login' && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void forgot()}
                        className="min-h-[44px] px-2 text-[13px] font-semibold text-cobalt-bright transition hover:text-cream"
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={busy || googleBusy}
                    className="btn-cobalt flex min-h-[52px] w-full items-center justify-center rounded-full text-sm font-bold disabled:opacity-60"
                  >
                    {busy && <Loader2 size={18} className="mr-2 animate-spin" />}
                    {busy
                      ? 'Please wait\u2026'
                      : mode === 'login'
                        ? 'Log in'
                        : 'Create account'}
                  </button>
                  <p className="pt-1 text-center text-[12px] leading-relaxed text-fog">
                    No account? VIBEIFY works fully without one — your library
                    stays on this device.
                  </p>
                  <p className="text-center text-[12px] leading-relaxed text-fog">
                    By continuing, you agree to our{' '}
                    <a className="font-semibold text-cobalt-bright underline-offset-4 hover:underline" href="/terms/" target="_blank" rel="noopener noreferrer">Terms</a>
                    {' '}and{' '}
                    <a className="font-semibold text-cobalt-bright underline-offset-4 hover:underline" href="/privacy/" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
                  </p>
                </form>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
