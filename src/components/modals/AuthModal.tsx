import { AnimatePresence, motion } from 'framer-motion'
import { Cloud, Loader2, LogOut, X } from 'lucide-react'
import { useState } from 'react'
import { friendlyAuthError, useAuth } from '../../store/auth'
import { useUi } from '../../store/ui'
import { LogoMark } from '../common/Logo'
import { useModalFocus } from '../../hooks/useModalFocus'

const inputCls =
  'w-full rounded-xl border border-line bg-ink px-4 py-3 text-[16px] text-cream placeholder:text-fog/70 outline-none transition focus:border-cobalt-bright'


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
  const { user, busy, googleBusy, signIn, signInWithGoogle, register, logout } = useAuth()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const close = () => {
    setError('')
    setPassword('')
    setOpen(false)
  }

  const panelRef = useModalFocus<HTMLDivElement>(open, close)

  const google = async () => {
    setError('')
    try {
      await signInWithGoogle()
      toast('Welcome to VIBEIFY \u2014 your library now syncs to the cloud')
      close()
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
        toast('Welcome to VIBEIFY — your library now syncs to the cloud')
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
          className="fixed inset-0 z-[90] grid place-items-end bg-black/70 backdrop-blur-sm sm:place-items-center"
          onClick={close}
          role="dialog"
          aria-modal="true"
          aria-label={user ? 'Your account' : mode === 'login' ? 'Log in' : 'Create account'}
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            initial={{ y: 40, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 30, opacity: 0 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className="max-h-[88dvh] w-full max-w-md overflow-x-hidden overflow-y-auto rounded-t-3xl border border-line bg-panel px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-6 sm:rounded-3xl sm:px-7"
            onClick={(e) => e.stopPropagation()}
          >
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
              <button className="icon-btn h-10 w-10" onClick={close} aria-label="Close" title="Close">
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
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold text-cream">
                      {user.displayName}
                    </span>
                    <span className="block truncate text-[13px] text-fog">{user.email}</span>
                  </span>
                </div>
                <button
                  className="mt-4 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full border border-line text-sm font-bold text-cream transition hover:border-cobalt-bright"
                  onClick={async () => {
                    await logout()
                    toast('Logged out — library stays on this device')
                    close()
                  }}
                >
                  <LogOut size={17} /> Log out
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={google}
                  disabled={googleBusy || busy}
                  aria-label="Continue with Google" title="Continue with Google"
                  className="btn-google flex min-h-[54px] w-full items-center justify-center gap-3 rounded-full bg-cream text-[15px] font-bold text-[#1f1f1f] shadow-[0_10px_30px_rgba(52,84,161,0.35)] transition hover:brightness-105 hover:shadow-[0_12px_36px_rgba(52,84,161,0.5)] active:scale-[0.985] disabled:opacity-60"
                >
                  {googleBusy ? (
                    <Loader2 size={20} className="animate-spin text-cobalt" />
                  ) : (
                    <GoogleG size={21} />
                  )}
                  {googleBusy ? 'Connecting to Google\u2026' : 'Continue with Google'}
                </button>
                <p className="mt-2.5 text-center text-[12px] text-fog">
                  New here? Google sign-in creates your account automatically.
                </p>
                <div className="my-5 flex items-center gap-3" aria-hidden="true">
                  <span className="h-px flex-1 bg-line" />
                  <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fog">
                    or continue with email
                  </span>
                  <span className="h-px flex-1 bg-line" />
                </div>
                {error && (
                  <p className="mb-4 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-[13px] leading-relaxed text-red-200" role="alert">
                    {error}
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
                  <input
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                    minLength={6}
                    maxLength={128}
                    className={inputCls}
                    aria-label="Password"
                  />
                  <button
                    type="submit"
                    disabled={busy || googleBusy}
                    className="btn-cobalt flex min-h-[52px] w-full items-center justify-center rounded-full text-sm font-bold disabled:opacity-60"
                  >
                    {busy
                      ? 'Please wait…'
                      : mode === 'login'
                        ? 'Log in & sync library'
                        : 'Create account'}
                  </button>
                  <p className="pt-1 text-center text-[12px] leading-relaxed text-fog">
                    No account? VIBEIFY works fully without one — your library
                    stays on this device.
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
