import { AnimatePresence, motion } from 'framer-motion'
import { Ban, Check, Download, Gauge, History, Mic2, MonitorSmartphone, Moon, Palette, Sparkles, Sun, Radio, RefreshCw, RotateCcw, Timer, Trash2, UserRound, Waves, X, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { clearHttpCache } from '../../services/api/http'
import { clearCatalogCache } from '../../services/api/saavn'
import { clearPlayCache } from '../../services/audioCache'
import { clearExternalCatalogCache } from '../../services/api/catalog'
import { clearLyricsCache } from '../../services/lyrics'
import { clearArtistImageCache } from '../../services/artistImage'
import { fmtMB } from '../../services/offline'
import { usePwa } from '../../services/pwa'
import { ACCENT_THEMES, AUDIO_QUALITIES, LYRICS_FLASH_STYLES, SPEEDS, THEME_MODES, useSettings } from '../../store/settings'
import { FlashPreview } from '../player/lyricsFlash'
import { useAuth } from '../../store/auth'
import { useLibrary } from '../../store/library'
import { useRecommendation } from '../../store/recommendation'
import { useStats } from '../../store/stats'
import { useUi } from '../../store/ui'
import { exportUserData } from '../../services/playlistIO'
import { ConfirmModal } from './Modals'
import { useModalFocus } from '../../hooks/useModalFocus'

function Toggle({
  checked, onChange, label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="relative h-11 w-[52px] flex-none rounded-full"
    >
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-1/2 h-8 -translate-y-1/2 rounded-full transition-colors duration-300 ${
          checked ? 'bg-cobalt' : 'bg-line'
        }`}
      />
      <span
        aria-hidden="true"
        className={`absolute top-1/2 h-6 w-6 -translate-y-1/2 rounded-full bg-cream shadow transition-all duration-300 ${
          checked ? 'left-[24px]' : 'left-1'
        }`}
      />
    </button>
  )
}

function Row({
  icon: Icon, title, hint, children,
}: {
  icon: typeof Radio
  title: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-ink/60 px-3.5 py-3.5 sm:gap-4 sm:px-4 sm:py-4">
      <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright">
        <Icon size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-cream">{title}</span>
        <span className="block text-[12px] leading-relaxed text-fog">{hint}</span>
      </span>
      {children}
    </div>
  )
}

export function SettingsModal() {
  const open = useUi((s) => s.settingsOpen)
  const setOpen = useUi((s) => s.setSettingsOpen)
  const toast = useUi((s) => s.toast)
  const settings = useSettings()
  const installEvent = usePwa((s) => s.installEvent)
  const installed = usePwa((s) => s.installed)
  const promptInstall = usePwa((s) => s.promptInstall)
  const requestInstall = usePwa((s) => s.requestInstall)
  const updateAvailable = usePwa((s) => s.updateAvailable)
  const applyUpdate = usePwa((s) => s.applyUpdate)
  const verifiedUser = useAuth((s) => s.user)
  const cachedUser = useAuth((s) => s.cachedUser)
  const authLoading = useAuth((s) => s.loading)
  const authUser = verifiedUser ?? (authLoading ? cachedUser : null)
  const setAuthOpen = useUi((s) => s.setAuthOpen)
  const recoPersonalized = useRecommendation((s) => s.personalized)
  const notInterestedCount = useRecommendation((s) => s.notInterested.length)
  const tasteCount = useRecommendation((s) => s.tasteArtists.length)
  const searchHistoryCount = useLibrary((s) => s.searchHistory.length)
  const recentCount = useLibrary((s) => s.recent.length)
  const [confirmClear, setConfirmClear] = useState(false)
  const [storageUsage, setStorageUsage] = useState<number | null>(null)
  const [clearingCache, setClearingCache] = useState(false)

  // Real on-device usage (library + caches + offline downloads) so the
  // cache row shows a number, not a guess. Refreshes when Settings opens.
  useEffect(() => {
    if (!open) return
    let live = true
    navigator.storage?.estimate?.()
      .then((est) => { if (live && Number.isFinite(est.usage)) setStorageUsage(est.usage ?? null) })
      .catch(() => {})
    return () => { live = false }
  }, [open])

  /** Cache-only cleanup: API/lyrics/artist-photo caches go; library,
   *  playlists, settings, account and offline downloads stay. */
  const clearCacheOnly = async () => {
    if (clearingCache) return
    setClearingCache(true)
    try {
      clearCatalogCache()
      await clearPlayCache()
      clearExternalCatalogCache()
      clearLyricsCache()
      clearArtistImageCache()
      await clearHttpCache()
      if ('caches' in window) {
        // Preserve offline downloads (vibeify-offline-*) — those are
        // songs the listener saved on purpose, not disposable cache.
        const names = (await caches.keys()).filter(
          (n) => /vibeify/i.test(n) && !n.startsWith('vibeify-offline'),
        )
        await Promise.all(names.map((n) => caches.delete(n)))
      }
      const est = await navigator.storage?.estimate?.().catch(() => null)
      if (est && Number.isFinite(est.usage)) setStorageUsage(est.usage ?? null)
      toast('Cache cleared — library and downloads kept')
    } catch {
      toast('Could not clear cache on this device')
    } finally {
      setClearingCache(false)
    }
  }
  const panelRef = useModalFocus<HTMLDivElement>(open, () => setOpen(false))
  const reduceMotion =
    typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true'

  const clearData = async () => {
    // Sign out first: otherwise Firebase session keys survive, the app
    // reloads still logged in, and cloud sync restores the "cleared"
    // library straight back.
    try {
      if (useAuth.getState().user) await useAuth.getState().logout()
    } catch {
      /* continue clearing locally */
    }
    try {
      // Every VIBEIFY key shape: vibeify-* stores, vibeify:* caches,
      // Firebase auth persistence, plus the presence session id.
      const keys = Object.keys(localStorage).filter(
        (k) => k.startsWith('vibeify-') || k.startsWith('vibeify:') || k.startsWith('firebase:'),
      )
      keys.forEach((k) => localStorage.removeItem(k))
      sessionStorage.removeItem('vibeify-session-id')
      await clearHttpCache() // IndexedDB API/lyrics TTL cache
      if ('caches' in window) {
        // Only our caches — the origin is shared with other sites.
        const names = (await caches.keys()).filter((n) => /vibeify/i.test(n))
        await Promise.all(names.map((n) => caches.delete(n)))
      }
    } catch {
      /* still reload */
    }
    useStats.getState().reset()
    window.location.reload()
  }

  const exportData = () => {
    const lib = useLibrary.getState()
    const stats = useStats.getState()
    exportUserData({
      account: verifiedUser ? { email: verifiedUser.email, displayName: verifiedUser.displayName, provider: verifiedUser.provider } : null,
      library: {
        liked: lib.liked, playlists: lib.playlists, followedArtists: lib.followedArtists,
        savedAlbums: lib.savedAlbums, recent: lib.recent, searchHistory: lib.searchHistory,
      },
      stats: { totalPlays: stats.totalPlays, totalSeconds: stats.totalSeconds, byTrack: stats.byTrack, byArtist: stats.byArtist, byDay: stats.byDay },
      recommendation: {
        personalized: recoPersonalized,
        notInterested: useRecommendation.getState().notInterested,
        tasteArtists: useRecommendation.getState().tasteArtists,
      },
      settings: {
        autoplaySimilar: settings.autoplaySimilar, dataSaver: settings.dataSaver, crossfadeSec: settings.crossfadeSec, gapless: settings.gapless,
        speed: settings.speed, audioQuality: settings.audioQuality,
        accentTheme: settings.accentTheme, lyricsFlashStyle: settings.lyricsFlashStyle,
        reduceMotion: settings.reduceMotion,
      },
    })
    toast('Your data exported as JSON')
  }

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: 'easeOut' }}
            className="modal-backdrop fixed inset-0 z-[90] grid place-items-end bg-black/70 backdrop-blur-sm sm:place-items-center sm:p-4"
            onClick={() => setOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Settings"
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
              <div className="mb-1 flex items-center justify-between">
                <div>
                  <p className="eyebrow">VIBEIFY</p>
                  <h3 className="mt-1 font-display text-[24px] font-semibold text-cream">Settings</h3>
                </div>
                <button className="icon-btn h-11 w-11 flex-none" onClick={() => setOpen(false)} aria-label="Close settings">
                  <X size={19} />
                </button>
              </div>

              <div className="mt-5 space-y-3">
                <div className="rounded-2xl border border-line bg-ink/60 px-4 py-4">
                  <div className="flex items-center gap-4">
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright">
                      {settings.theme === 'light' ? <Sun size={19} /> : settings.theme === 'system' ? <MonitorSmartphone size={19} /> : <Moon size={19} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-cream">Appearance</span>
                      <span className="block text-[12px] leading-relaxed text-fog">Dark, light, or follow your device. The player stays dark.</span>
                    </span>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Appearance">
                    {THEME_MODES.map((t) => {
                      const active = settings.theme === t.id
                      const Icon = t.id === 'light' ? Sun : t.id === 'system' ? MonitorSmartphone : Moon
                      return (
                        <button key={t.id} role="radio" aria-checked={active}
                          onClick={() => { settings.setTheme(t.id); toast(`Appearance: ${t.label}`) }}
                          className={`flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2 transition active:scale-95 ${active ? 'border-cobalt-bright bg-cobalt/[0.14] text-cream' : 'border-line text-fog hover:border-fog/50'}`}>
                          <Icon size={17} />
                          <span className="text-[12px] font-semibold">{t.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                                <div className="rounded-2xl border border-line bg-ink/60 px-4 py-4">
                  <div className="flex items-center gap-4">
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright">
                      <Palette size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-cream">Accent theme</span>
                      <span className="block text-[12px] leading-relaxed text-fog">Buttons, highlights and glows follow your colour.</span>
                    </span>
                  </div>
                  <div className="mt-4 grid grid-cols-5 gap-2" role="radiogroup" aria-label="Accent theme">
                    {ACCENT_THEMES.map((t) => {
                      const active = settings.accentTheme === t.id
                      return (
                        <button key={t.id} role="radio" aria-checked={active} aria-label={t.label} title={t.label}
                          onClick={() => { settings.setAccentTheme(t.id); toast(`Accent: ${t.label}`) }}
                          className={`flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-1 py-2 transition ${active ? 'border-cobalt-bright bg-cobalt/[0.14]' : 'border-line hover:border-fog/50'}`}>
                          <span className="grid h-8 w-8 place-items-center rounded-full shadow-lg" style={{ background: `linear-gradient(145deg, ${t.bright}, ${t.color} 60%, ${t.deep})` }}>
                            {active && <Check size={15} className="text-white" />}
                          </span>
                          <span className={`text-[11px] font-semibold ${active ? 'text-cream' : 'text-fog'}`}>{t.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
<Row
                  icon={Radio}
                  title="Smart Queue"
                  hint="Near the end of your queue, VIBEIFY adds similar songs so the music never stops."
                >
                  <Toggle
                    label="Smart Queue"
                    checked={settings.autoplaySimilar}
                    onChange={(v) => {
                      settings.setAutoplaySimilar(v)
                      toast(v ? 'Smart Queue on' : 'Smart Queue off')
                    }}
                  />
                </Row>
                <Row
                  icon={Sparkles}
                  title="Personalized recommendations"
                  hint="On this device only: likes, plays, skips, searches and taste picks shape your mixes. Turn off and recommendations use trending songs instead — your history is not used."
                >
                  <Toggle
                    label="Personalized recommendations"
                    checked={recoPersonalized}
                    onChange={(v) => {
                      useRecommendation.getState().setPersonalized(v)
                      toast(v ? 'Personalized recommendations on' : 'Personalized recommendations off — trending only')
                    }}
                  />
                </Row>
                {(notInterestedCount > 0 || tasteCount > 0) && (
                  <Row
                    icon={Ban}
                    title="Recommendation data"
                    hint={`${notInterestedCount} hidden ${notInterestedCount === 1 ? 'song' : 'songs'} · ${tasteCount} taste ${tasteCount === 1 ? 'pick' : 'picks'} on this device. Clearing also clears search history; liked songs and playlists stay.`}
                  >
                    <button
                      className="flex min-h-[44px] flex-none items-center rounded-full border border-line px-5 text-sm font-bold text-cream transition hover:border-cobalt-bright"
                      onClick={() => {
                        useRecommendation.getState().clearRecommendationData()
                        useLibrary.getState().clearSearchHistory()
                        try { localStorage.removeItem('vibeify-reco-cache-v1') } catch { /* ignore */ }
                        toast('Recommendation data cleared')
                      }}
                    >
                      Clear
                    </button>
                  </Row>
                )}
                <Row
                  icon={Gauge}
                  title="Data Saver"
                  hint="Light stream quality, smaller artwork and no background prefetch — made for mobile data."
                >
                  <Toggle
                    label="Data Saver"
                    checked={settings.dataSaver}
                    onChange={(v) => {
                      settings.setDataSaver(v)
                      toast(v ? 'Data Saver on' : 'Data Saver off · HD quality')
                    }}
                  />
                </Row>

                <div className="rounded-2xl border border-line bg-ink/60 px-4 py-4">
                  <div className="flex items-center gap-4">
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright">
                      <Timer size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-cream">Crossfade</span>
                      <span className="block text-[12px] leading-relaxed text-fog">
                        Songs blend into each other, DJ-style — no silent gap.
                      </span>
                    </span>
                    <span className="flex-none rounded-full bg-cobalt/[0.2] px-3 py-1 text-[12px] font-bold text-cream">
                      {settings.crossfadeSec === 0 ? 'Off' : `${settings.crossfadeSec}s`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={8}
                    step={1}
                    value={settings.crossfadeSec}
                    aria-label="Crossfade seconds"
                    className="mt-4 w-full"
                    style={{ '--fill': `${(settings.crossfadeSec / 8) * 100}%` } as React.CSSProperties}
                    onChange={(e) => settings.setCrossfadeSec(Number(e.target.value))}
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] font-medium text-fog">
                    <span>Off</span><span>4s</span><span>8s</span>
                  </div>
                </div>

                <Row
                  icon={Waves}
                  title="Gapless playback"
                  hint="The next song is ready before this one ends — seamless, album-style."
                >
                  <Toggle
                    label="Gapless playback"
                    checked={settings.gapless}
                    onChange={(v) => {
                      settings.setGapless(v)
                      toast(v ? 'Gapless playback on' : 'Gapless playback off')
                    }}
                  />
                </Row>

                <div className="rounded-2xl border border-line bg-ink/60 px-4 py-4">
                  <div className="flex items-center gap-4">
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright">
                      <Gauge size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-cream">Playback speed</span>
                      <span className="block text-[12px] leading-relaxed text-fog">
                        Pitch stays natural at every speed.
                      </span>
                    </span>
                  </div>
                  <div className="mt-4 grid grid-cols-6 gap-1.5" role="radiogroup" aria-label="Playback speed">
                    {SPEEDS.map((rate) => (
                      <button
                        key={rate}
                        role="radio"
                        aria-checked={settings.speed === rate}
                        onClick={() => settings.setSpeed(rate)}
                        className={`min-h-[44px] rounded-xl text-[13px] font-bold transition active:scale-95 ${
                          settings.speed === rate
                            ? 'bg-cobalt text-cream shadow-lg shadow-cobalt/40'
                            : 'border border-line bg-panel text-fog hover:text-cream'
                        }`}
                      >
                        {rate}×
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-ink/60 px-4 py-4">
                  <div className="flex items-center gap-4">
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright">
                      <Waves size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-cream">Audio quality</span>
                      <span className="block text-[12px] leading-relaxed text-fog">
                        Streaming bitrate. Applies right away, even mid-song.
                      </span>
                    </span>
                    <span className="flex-none rounded-full bg-cobalt/[0.2] px-3 py-1 text-[12px] font-bold text-cream">
                      {settings.audioQuality === 'high'
                        ? 'HD'
                        : AUDIO_QUALITIES.find((q) => q.id === settings.audioQuality)?.label}
                    </span>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Audio quality">
                    {AUDIO_QUALITIES.map((q) => {
                      const selected = settings.audioQuality === q.id
                      return (
                        <button
                          key={q.id}
                          role="radio"
                          aria-checked={selected}
                          onClick={() => {
                            settings.setAudioQuality(q.id)
                            toast(q.id === 'high' ? 'Audio quality: High · HD' : `Audio quality: ${q.label} · ${q.hint}`)
                          }}
                          className={`min-h-[64px] rounded-2xl px-2 py-2.5 text-center transition active:scale-95 ${
                            selected
                              ? 'bg-cobalt/[0.16] shadow-lg shadow-cobalt/30 ring-2 ring-cobalt-bright'
                              : 'border border-line bg-panel hover:border-cobalt/50'
                          }`}
                        >
                          <span className={`block text-[14px] font-bold ${selected ? 'text-cream' : 'text-cream/85'}`}>
                            {q.label}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-snug text-fog">{q.hint}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-ink/60 px-4 py-4">
                  <div className="flex items-center gap-4">
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright">
                      <Mic2 size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-cream">Lyrics animation</span>
                      <span className="block text-[12px] leading-relaxed text-fog">
                        How each word flashes while the song plays. Tap to apply.
                      </span>
                    </span>
                  </div>
                  <div
                    className="mt-4 grid grid-cols-2 gap-2"
                    role="radiogroup"
                    aria-label="Lyrics animation style"
                  >
                    {LYRICS_FLASH_STYLES.map((s) => {
                      const selected = settings.lyricsFlashStyle === s.id
                      return (
                        <button
                          key={s.id}
                          role="radio"
                          aria-checked={selected}
                          onClick={() => {
                            settings.setLyricsFlashStyle(s.id)
                            toast(`Lyrics animation: ${s.label}`)
                          }}
                          className={`rounded-2xl p-2.5 text-left transition active:scale-95 ${
                            selected
                              ? 'bg-cobalt/[0.16] shadow-lg shadow-cobalt/30 ring-2 ring-cobalt-bright'
                              : 'border border-line bg-panel hover:border-cobalt/50'
                          }`}
                        >
                          <span className="grid h-12 place-items-center overflow-hidden rounded-xl bg-ink px-2">
                            <FlashPreview style={s.id} />
                          </span>
                          <span
                            className={`mt-2 block text-[13px] font-bold ${
                              selected ? 'text-cream' : 'text-cream/85'
                            }`}
                          >
                            {s.label}
                          </span>
                          <span className="block text-[11px] leading-snug text-fog">{s.hint}</span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="mt-5 border-t border-line/70 pt-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[13px] font-bold text-cream">Lyrics sync</span>
                      <span className="rounded-full bg-cobalt/[0.2] px-3 py-1 text-[12px] font-bold text-cream">
                        {settings.lyricsSyncOffsetSec > 0 ? '+' : ''}
                        {settings.lyricsSyncOffsetSec.toFixed(2).replace(/0$/, '')}s
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-fog">
                      If lyrics feel late, use +; if they are ahead, use −. This applies to all songs; adjust a single song with − / + in the lyrics view.
                    </p>
                    <div className="mt-3 flex items-center gap-3">
                      <span className="text-[11px] font-bold text-fog">−3s</span>
                      <input
                        type="range"
                        min={-3}
                        max={3}
                        step={0.25}
                        value={settings.lyricsSyncOffsetSec}
                        onChange={(e) => settings.setLyricsSyncOffsetSec(Number(e.target.value))}
                        aria-label="Lyrics sync offset in seconds"
                        className="h-2 flex-1 cursor-pointer appearance-none rounded-full bg-line accent-[#3454A1] [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-cream [&::-webkit-slider-thumb]:shadow-lg"
                      />
                      <span className="text-[11px] font-bold text-fog">+3s</span>
                      {settings.lyricsSyncOffsetSec !== 0 && (
                        <button
                          onClick={() => settings.setLyricsSyncOffsetSec(0)}
                          className="flex-none rounded-full border border-line px-3 py-1.5 text-[11px] font-bold text-cream/85 transition hover:border-cobalt/60 active:scale-95"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <Row
                  icon={UserRound}
                  title={authUser ? authUser.displayName : 'Account'}
                  hint={authUser ? `${authUser.email} · library syncing` : 'Log in to sync liked songs & playlists.'}
                >
                  <button
                    className="btn-cobalt flex min-h-[44px] flex-none items-center rounded-full px-5 text-sm font-bold"
                    onClick={() => { setOpen(false); setAuthOpen(true) }}
                  >
                    {authUser ? 'Manage' : 'Log in'}
                  </button>
                </Row>

                <Row
                  icon={Zap}
                  title="Reduce motion"
                  hint="Calms decorative animation across the app."
                >
                  <Toggle
                    label="Reduce motion"
                    checked={settings.reduceMotion}
                    onChange={(v) => {
                      settings.setReduceMotion(v)
                      toast(v ? 'Reduce motion on' : 'Reduce motion off')
                    }}
                  />
                </Row>

                <Row
                  icon={Download}
                  title="Export my data"
                  hint="Library, playlists, stats and settings as JSON."
                >
                  <button
                    className="btn-cobalt flex min-h-[44px] flex-none items-center rounded-full px-5 text-sm font-bold"
                    onClick={exportData}
                  >
                    Export
                  </button>
                </Row>

                {(searchHistoryCount > 0 || recentCount > 0) && (
                  <Row
                    icon={History}
                    title="Search & listening history"
                    hint={`${searchHistoryCount} ${searchHistoryCount === 1 ? 'search' : 'searches'} · ${recentCount} recent ${recentCount === 1 ? 'song' : 'songs'} on this device.`}
                  >
                    <button
                      className="flex min-h-[44px] flex-none items-center rounded-full border border-line px-5 text-sm font-bold text-cream transition hover:border-cobalt-bright"
                      onClick={() => {
                        useLibrary.getState().clearSearchHistory()
                        useLibrary.getState().clearRecent()
                        toast('History cleared')
                      }}
                    >
                      Clear
                    </button>
                  </Row>
                )}

                <Row
                  icon={RotateCcw}
                  title="Reset settings"
                  hint="Accent, quality, speed, crossfade and lyrics back to defaults."
                >
                  <button
                    className="flex min-h-[44px] flex-none items-center rounded-full border border-line px-5 text-sm font-bold text-cream transition hover:border-cobalt-bright"
                    onClick={() => { settings.resetSettings(); toast('Settings reset') }}
                  >
                    Reset
                  </button>
                </Row>

                {updateAvailable && (
                  <Row
                    icon={RefreshCw}
                    title="Update ready"
                    hint="A new version of VIBEIFY is downloaded."
                  >
                    <button
                      className="btn-cobalt flex min-h-[44px] flex-none items-center rounded-full px-5 text-sm font-bold"
                      onClick={applyUpdate}
                    >
                      Refresh
                    </button>
                  </Row>
                )}

                {!installed && (
                  <Row
                    icon={Download}
                    title="Install VIBEIFY"
                    hint={
                      installEvent
                        ? 'Add it to your home screen — opens like an app.'
                        : 'Use your browser menu → “Add to Home Screen”.'
                    }
                  >
                    {installEvent ? (
                      <button
                        className="btn-cobalt flex-none rounded-full px-5 py-2.5 text-sm font-bold"
                        onClick={() => void promptInstall()}
                      >
                        Install
                      </button>
                    ) : (
                      <button
                        className="btn-cobalt flex-none rounded-full px-5 py-2.5 text-sm font-bold"
                        onClick={() => void requestInstall()}
                      >
                        Install
                      </button>
                    )}
                  </Row>
                )}

                <Row
                  icon={Gauge}
                  title="Storage & cache"
                  hint={
                    storageUsage != null
                      ? `${fmtMB(storageUsage)} used on this device. Clearing cache keeps your library, playlists and offline downloads.`
                      : 'Clearing cache keeps your library, playlists and offline downloads.'
                  }
                >
                  <button
                    className="flex min-h-[44px] flex-none items-center rounded-full border border-line px-5 text-sm font-bold text-cream transition hover:border-cobalt-bright disabled:opacity-50"
                    disabled={clearingCache}
                    onClick={() => void clearCacheOnly()}
                  >
                    {clearingCache ? 'Clearing…' : 'Clear cache'}
                  </button>
                </Row>

                <button
                  onClick={() => setConfirmClear(true)}
                  className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl border border-line bg-ink/60 px-4 py-4 text-left transition hover:border-[#b3402f]"
                >
                  <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-[#b3402f]/15 text-[#e08a7a]">
                    <Trash2 size={19} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-cream">Clear cache & data</span>
                    <span className="block text-[12px] leading-relaxed text-fog">
                      Removes library, stats, settings and cached files on this device.
                    </span>
                  </span>
                </button>
              </div>

              <p className="mt-6 text-center text-[11px] font-semibold tracking-[0.28em] text-fog/70">
                VIBEIFY · FEEL THE MUSIC
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <ConfirmModal
        open={confirmClear}
        title="Clear everything?"
        message="Your library, playlists, liked songs, stats and settings on this device will be removed. This cannot be undone."
        confirmLabel="Clear data"
        onConfirm={() => void clearData()}
        onClose={() => setConfirmClear(false)}
      />
    </>
  )
}
