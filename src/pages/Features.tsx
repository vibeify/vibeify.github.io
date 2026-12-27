import {
  ArrowRight, AudioLines, BarChart3, Compass, Download, Gauge, Keyboard, ListMusic, Mic, Palette, Settings2, Sparkles, Waves,
} from 'lucide-react'
import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FeatureHub } from '../components/common/FeatureHub'
import { useUi } from '../store/ui'

/**
 * Features — every new VIBEIFY feature in one place, reached from the
 * menu (sidebar on desktop, bottom nav on mobile), not buried in Home.
 * Menu shortcuts deep-link here with ?section=ai-dj|radio.
 */
export default function Features() {
  const [params] = useSearchParams()
  const setSettingsOpen = useUi((s) => s.setSettingsOpen)
  const setShortcutsOpen = useUi((s) => s.setShortcutsOpen)

  useEffect(() => {
    const section = params.get('section')
    if (!section) return
    // Scroll the app's own scroll container (not the window) and
    // highlight the card. Retried because page-enter animation /
    // scroll restoration on navigation can undo a single early
    // scrollIntoView, which left deep-linked sections at the page top.
    const timers: ReturnType<typeof setTimeout>[] = []
    const go = () => {
      const el = document.getElementById(`feature-${section}`)
      const main = document.getElementById('main-scroll')
      if (!el) return
      el.classList.add('feature-highlight')
      if (main) {
        const top =
          main.scrollTop +
          (el.getBoundingClientRect().top - main.getBoundingClientRect().top) -
          Math.max(16, (main.clientHeight - el.clientHeight) / 2)
        main.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
      } else {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    }
    timers.push(setTimeout(go, 120), setTimeout(go, 550))
    timers.push(
      setTimeout(() => {
        document
          .getElementById(`feature-${section}`)
          ?.classList.remove('feature-highlight')
      }, 2800),
    )
    return () => timers.forEach(clearTimeout)
  }, [params])

  const more = [
    {
      icon: Waves,
      title: 'Crossfade & Gapless',
      text: 'Songs blend into each other DJ-style, with no silent gap between tracks.',
      action: 'Open settings',
      onClick: () => setSettingsOpen(true),
    },
    {
      icon: Download,
      title: 'Offline Downloads',
      text: 'Save songs on this device and keep listening with no network at all.',
      action: 'Go to Library',
      to: '/library',
    },
    {
      icon: BarChart3,
      title: 'Listening Stats & Wrapped',
      text: 'Your minutes, top artists and most-played songs — with a shareable Wrapped card.',
      action: 'See your Wrapped',
      to: '/library',
    },
    {
      icon: Compass,
      title: 'Discover Your Vibe',
      text: 'Pick a mood and let VIBEIFY build the perfect set around it.',
      action: 'Discover your vibe',
      to: '/vibe',
    },
    {
      icon: AudioLines,
      title: 'Synced Lyrics',
      text: 'Apple Music style synced lyrics with smooth word-by-word Light Sweep animation.',
      action: 'Find a song',
      to: '/search',
    },
    {
      icon: Mic,
      title: 'Voice Search',
      text: 'Tap the mic in Search and just say the song, artist or mood — no typing needed.',
      action: 'Try voice search',
      to: '/search',
    },
    {
      icon: Palette,
      title: 'Accent Themes & HD Audio',
      text: 'Five accent colours, HD streaming quality, playback speed and six lyrics animation styles with live previews in Settings.',
      action: 'Open settings',
      onClick: () => setSettingsOpen(true),
    },
    {
      icon: Sparkles,
      title: 'Smart Queue',
      text: 'Near the end of your queue, similar songs are added automatically so the music never stops.',
      action: 'Open settings',
      onClick: () => setSettingsOpen(true),
    },
    {
      icon: Gauge,
      title: 'Data Saver',
      text: 'One tap for mobile data: light stream quality, smaller artwork and no background prefetch.',
      action: 'Open settings',
      onClick: () => setSettingsOpen(true),
    },
    {
      icon: ListMusic,
      title: 'Playlist Import & Export',
      text: 'Back up your playlists as a file, or bring one in — your library stays yours.',
      action: 'Go to Library',
      to: '/library',
    },
    {
      icon: Keyboard,
      title: 'Keyboard Shortcuts',
      text: 'Space to play or pause, arrows to seek and change volume, Ctrl+K to search instantly.',
      action: 'See shortcuts',
      onClick: () => setShortcutsOpen(true),
      desktopOnly: true,
    },
  ]

  return (
    <div className="px-5 pt-2 md:px-8">
      <p className="eyebrow flex items-center gap-2">
        <Sparkles size={13} /> New on VIBEIFY
      </p>
      <h1 className="mt-2 font-display text-[32px] font-semibold leading-tight text-cream sm:text-[40px]">
        Features
      </h1>
      <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-fog">
        AI DJ, song radio and more — everything new,
        in one place, straight from the menu.
      </p>

      <div className="mt-7">
        <FeatureHub />
      </div>

      <h2 className="mt-10 font-display text-[22px] font-semibold text-cream">
        More to explore
      </h2>
      <div className="mt-4 grid gap-3.5 sm:grid-cols-2 md:gap-4">
        {more.map(({ icon: Icon, title, text, action, to, onClick, desktopOnly }) => {
          const inner = (
            <>
              <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-cobalt/[0.18] text-cobalt-bright ring-1 ring-cobalt/40">
                <Icon size={19} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold text-cream">{title}</span>
                <span className="mt-1 block text-[13px] leading-relaxed text-fog">{text}</span>
                <span className="mt-2.5 inline-flex items-center gap-1.5 text-[12px] font-bold text-cobalt-bright">
                  {action} <ArrowRight size={13} />
                </span>
              </span>
            </>
          )
          const cls =
            `${desktopOnly ? 'hidden md:flex' : 'flex'} min-h-[44px] items-start gap-4 rounded-[24px] border border-line bg-panel p-5 text-left transition hover:border-cobalt/60 hover:bg-cobalt/[0.06]`
          return to ? (
            <Link key={title} to={to} className={cls} aria-label={`${title} — ${action}`}>
              {inner}
            </Link>
          ) : (
            <button key={title} onClick={onClick} className={cls} aria-label={`${title} — ${action}`}>
              {inner}
            </button>
          )
        })}
      </div>

      <p className="mt-8 flex items-center gap-2 text-[12px] font-semibold text-fog">
        <Settings2 size={14} className="text-cobalt-bright" />
        Crossfade seconds, gapless and audio quality live in Settings.
      </p>
    </div>
  )
}
