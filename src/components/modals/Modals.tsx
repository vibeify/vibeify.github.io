import { AnimatePresence, motion } from 'framer-motion'
import { Check, ExternalLink, Keyboard, ListMusic, Plus, X } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { sameSong, useLibrary } from '../../store/library'
import { useModalFocus } from '../../hooks/useModalFocus'
import { useUi } from '../../store/ui'
import { usePlayer } from '../../store/player'

function Shell({
  open, onClose, title, children,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
}) {
  const panelRef = useModalFocus<HTMLDivElement>(open, onClose)
  // In-app Reduce motion (Settings): fade only, no spring travel.
  // (MotionConfig already does this for the OS setting.)
  const reduceMotion =
    typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true'
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: 'easeOut' }}
          className="modal-backdrop fixed inset-0 z-[90] grid place-items-end bg-black/70 backdrop-blur-sm sm:place-items-center sm:p-4"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label={title}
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
            className="modal-panel modal-scroll max-h-[calc(100dvh-0.5rem)] w-full max-w-md overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl border border-line bg-panel p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:max-h-[calc(100dvh-2rem)] sm:rounded-3xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" aria-hidden="true" />
            <div className="mb-5 flex items-center justify-between">
              <h3 className="font-display text-[22px] font-semibold text-cream">{title}</h3>
              <button className="icon-btn -mr-2 h-11 w-11 flex-none" onClick={onClose} aria-label="Close" title="Close">
                <X size={19} />
              </button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const inputCls =
  'min-w-0 w-full rounded-xl border border-line bg-ink px-4 py-3 text-[16px] text-cream placeholder:text-fog/70 outline-none transition focus:border-cobalt-bright'

export const PlaylistPicker = memo(function PlaylistPicker() {
  const track = useUi((s) => s.playlistPickerTrack)
  const close = useUi((s) => s.closePlaylistPicker)
  const toast = useUi((s) => s.toast)
  // Narrow selectors + open-gated list: whole-store subscription
  // re-rendered this always-mounted picker on any library change,
  // rebuilding up to 100 playlist rows (each scanning up to 500
  // tracks with sameSong, twice) even while closed.
  const playlists = useLibrary((s) => s.playlists)
  const addToPlaylist = useLibrary((s) => s.addToPlaylist)
  const createPlaylist = useLibrary((s) => s.createPlaylist)
  const [name, setName] = useState('')
  // Latch the last track so the list stays painted during the exit
  // animation instead of collapsing to an empty panel.
  const [lastTrack, setLastTrack] = useState(track)
  if (track && track !== lastTrack) setLastTrack(track)
  const shownTrack = track ?? lastTrack
  const alreadyAdded = useMemo(
    () =>
      shownTrack
        ? new Set(playlists.filter((p) => p.tracks.some((x) => sameSong(x, shownTrack))).map((p) => p.id))
        : new Set<string>(),
    [shownTrack, playlists],
  )

  return (
    <Shell open={!!track} onClose={close} title="Add to playlist">
      {shownTrack && (
      <>
      <div className="space-y-1.5">
        {playlists.map((p) => (
          <button
            key={p.id}
            className="flex min-h-[52px] w-full items-center gap-3 rounded-xl px-3 text-left transition hover:bg-white/[0.05]"
            onClick={() => {
              if (!track) return
              const added = addToPlaylist(p.id, track)
              toast(added ? `Added to ${p.name}` : 'Already in this playlist')
              close()
            }}
          >
            <span className="grid h-11 w-11 flex-none place-items-center overflow-hidden rounded-lg bg-ink text-fog">
              {p.tracks[0]?.artwork ? (
                <img src={p.tracks[0].artwork} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
              ) : (
                <ListMusic size={19} />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold text-cream">{p.name}</span>
              <span className="text-[12px] text-fog">
                {p.tracks.length} songs
                {alreadyAdded.has(p.id) ? ' · Already added' : ''}
              </span>
            </span>
            {alreadyAdded.has(p.id) ? (
              <Check size={17} className="flex-none text-cobalt-bright" aria-hidden="true" />
            ) : (
              <Plus size={17} className="flex-none text-fog" aria-hidden="true" />
            )}
          </button>
        ))}
        {!playlists.length && (
          <p className="py-3 text-sm text-fog">No playlists yet — create your first one below.</p>
        )}
      </div>
      <form
        className="mt-5 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!track) return
          const p = createPlaylist(name || 'My playlist')
          addToPlaylist(p.id, track)
          toast(`Created ${p.name} and added song`)
          setName('')
          close()
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New playlist name"
          maxLength={80}
          className={inputCls}
          aria-label="New playlist name"
        />
        <button type="submit" className="btn-cobalt flex-none rounded-xl px-4 text-sm font-semibold">
          Create
        </button>
      </form>
      </>
      )}
    </Shell>
  )
})

export function CreatePlaylistModal() {
  const open = useUi((s) => s.createPlaylistOpen)
  const setOpen = useUi((s) => s.setCreatePlaylistOpen)
  const toast = useUi((s) => s.toast)
  const create = useLibrary((s) => s.createPlaylist)
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')

  return (
    <Shell open={open} onClose={() => setOpen(false)} title="New playlist">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          const p = create(name, desc)
          toast(`Playlist “${p.name}” created`)
          setName('')
          setDesc('')
          setOpen(false)
        }}
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Playlist name"
          maxLength={80}
          className={inputCls}
          aria-label="Playlist name"
          required
        />
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="Description (optional)"
          maxLength={300}
          rows={3}
          className={`${inputCls} resize-none`}
          aria-label="Playlist description"
        />
        <button type="submit" className="btn-primary flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-sm font-bold">
          <Check size={17} /> Create playlist
        </button>
      </form>
    </Shell>
  )
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  const hasPlayer = usePlayer((s) => !!s.current)
  const dismiss = useUi((s) => s.dismiss)
  const installBannerVisible = useUi((s) => s.installBannerVisible)
  const reduceMotion =
    typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true'
  // The install banner (Layout, z-60) lives in the same bottom zone:
  // when it is up, toasts stack above it (banner is ~4.25rem tall)
  // instead of covering / being covered by it.
  const bottom = installBannerVisible
    ? hasPlayer
      ? 'bottom-[calc(14.5rem+env(safe-area-inset-bottom))] md:bottom-[12.75rem]'
      : 'bottom-[calc(10rem+env(safe-area-inset-bottom))] md:bottom-28'
    : hasPlayer
      ? 'bottom-[calc(9.5rem+env(safe-area-inset-bottom))] md:bottom-28'
      : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-28'
  return (
    <div className={`toast-stack pointer-events-none fixed left-1/2 z-[100] flex w-full max-w-sm -translate-x-1/2 flex-col items-center gap-2 px-4 ${bottom}`} aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout={!reduceMotion}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { opacity: 0, y: 8, scale: 0.97, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } }
            }
            transition={
              reduceMotion
                ? { duration: 0.15, ease: 'easeOut' }
                : { type: 'spring', damping: 26, stiffness: 420, mass: 0.8 }
            }
            className="toast-item pointer-events-auto flex max-w-full items-center gap-2 rounded-3xl border border-line bg-panel2 py-1.5 pl-5 pr-1.5 text-[13px] font-semibold text-cream shadow-2xl shadow-black/70 sm:rounded-full"
            role="status"
          >
            <span className="line-clamp-2 min-w-0 tabular-nums">{t.message}</span>
            {t.actionLabel && t.onAction && (
              <button
                className="flex min-h-[44px] flex-none items-center rounded-full bg-cobalt px-4 text-[12px] font-bold text-cream transition hover:bg-cobalt-bright"
                onClick={() => { t.onAction?.(); dismiss(t.id) }}
              >
                {t.actionLabel}
              </button>
            )}
            <button className="icon-btn h-11 w-11 flex-none" onClick={() => dismiss(t.id)} aria-label="Dismiss notification">
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}

export function ConfirmModal({
  open, title, message, confirmLabel = 'Delete', onConfirm, onClose, children,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  onConfirm: () => void
  onClose: () => void
  children?: React.ReactNode
}) {
  return (
    <Shell open={open} onClose={onClose} title={title}>
      <p className="text-[14px] leading-relaxed text-fog">{message}</p>
      {children}
      <div className="mt-6 flex gap-3">
        <button
          onClick={onClose}
          className="min-h-[50px] flex-1 rounded-full border border-line bg-ink text-sm font-bold text-cream transition hover:border-cobalt-bright"
        >
          Cancel
        </button>
        <button
          onClick={() => { onConfirm(); onClose() }}
          className="min-h-[50px] flex-1 rounded-full bg-[#b3402f] text-sm font-bold text-cream shadow-lg shadow-black/50 transition hover:brightness-110 active:scale-[0.98]"
        >
          {confirmLabel}
        </button>
      </div>
    </Shell>
  )
}

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['← / →', 'Seek −10s / +10s'],
  ['↑ / ↓', 'Volume up / down'],
  ['Ctrl/⌘ + K', 'Search'],
  ['Esc', 'Close dialog'],
  ['?', 'This help'],
]

export function ShortcutsModal() {
  const open = useUi((s) => s.shortcutsOpen)
  const setOpen = useUi((s) => s.setShortcutsOpen)
  return (
    <Shell open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts">
      <ul className="space-y-1.5">
        {SHORTCUTS.map(([key, label]) => (
          <li
            key={key}
            className="flex items-center justify-between gap-4 rounded-xl border border-line bg-ink/60 px-4 py-3"
          >
            <span className="text-[14px] font-medium text-cream">{label}</span>
            <kbd className="flex-none rounded-lg border border-line bg-panel2 px-2.5 py-1 text-[12px] font-bold text-silver">
              {key}
            </kbd>
          </li>
        ))}
      </ul>
    </Shell>
  )
}


export function AboutModal() {
  const open = useUi((s) => s.aboutOpen)
  const setOpen = useUi((s) => s.setAboutOpen)
  const setShortcutsOpen = useUi((s) => s.setShortcutsOpen)
  return (
    <Shell open={open} onClose={() => setOpen(false)} title="About VIBEIFY">
      <p className="eyebrow">Feel the music</p>
      <p className="mt-3 text-[14px] leading-relaxed text-fog">
        VIBEIFY is a premium music streaming experience — smart
        recommendations, synced lyrics, HD audio, playlists
        and a player that stays with you across every page.
      </p>
      <div className="mt-5 space-y-2.5 rounded-2xl border border-line bg-ink/60 p-4 text-[13px]">
        <p className="flex flex-wrap justify-between gap-x-4 gap-y-0.5"><span className="text-fog">Crafted by</span><span className="font-semibold text-cream">Krishna — BCA student &amp; developer</span></p>
        <p className="flex justify-between gap-4"><span className="text-fog">Version</span><span className="font-semibold text-cream">v1.0.0</span></p>
        <p className="flex flex-wrap justify-between gap-x-4 gap-y-0.5"><span className="text-fog">Stack</span><span className="font-semibold text-cream">React · TypeScript · Tailwind · Firebase</span></p>
      </div>
      <div className="mt-5 flex flex-wrap gap-2.5">
        <a
          href="https://github.com/vibeify"
          target="_blank"
          rel="noopener noreferrer"
          className="btn-cobalt inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold"
        >
          GitHub <ExternalLink size={15} />
        </a>
        <button
          onClick={() => { setOpen(false); setShortcutsOpen(true) }}
          className="btn-glass inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold"
        >
          <Keyboard size={16} /> Keyboard shortcuts
        </button>
      </div>
      <p className="mt-5 text-[12px] leading-relaxed text-fog/80">
        Unofficial fan project. Music catalog via iTunes and Deezer;
        artist photos via Deezer, lyrics via LRCLIB.
      </p>
    </Shell>
  )
}
