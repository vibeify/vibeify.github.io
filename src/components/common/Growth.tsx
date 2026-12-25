import { Download, ImageDown, Link2, MessageCircle, Send, Share2 } from 'lucide-react'
import { usePwa } from '../../services/pwa'
import { useUi } from '../../store/ui'
import type { Track } from '../../types'
import { shareApp, shareAppToChannel, shareTrackCard, shareTrackToChannel } from '../../utils/share'

const chip =
  'flex min-h-[44px] items-center gap-2 rounded-full border border-line bg-panel px-4 text-[13px] font-semibold text-cream transition hover:border-cobalt/60 hover:text-white active:scale-95'

/** Social share row for a song — WhatsApp / Telegram / X + share-card image. */
export function TrackShareRow({ track }: { track: Track }) {
  const toast = useUi((s) => s.toast)
  return (
    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5" aria-label="Share this song">
      <button className={chip} onClick={() => shareTrackToChannel(track, 'whatsapp')}>
        <MessageCircle size={16} className="text-[#25d366]" /> WhatsApp
      </button>
      <button className={chip} onClick={() => shareTrackToChannel(track, 'telegram')}>
        <Send size={16} className="text-[#37aee2]" /> Telegram
      </button>
      <button className={chip} onClick={() => shareTrackToChannel(track, 'x')}>
        <Share2 size={16} /> Post
      </button>
      <button className={chip} onClick={() => void shareTrackCard(track, toast)}>
        <ImageDown size={16} className="text-cobalt-bright" /> Share card
      </button>
    </div>
  )
}

/** Invite-friends card (viral loop) + install entry point. Home footer. */
export function InviteCard() {
  const toast = useUi((s) => s.toast)
  const installEvent = usePwa((s) => s.installEvent)
  const installed = usePwa((s) => s.installed)
  const promptInstall = usePwa((s) => s.promptInstall)
  return (
    <section aria-label="Share VIBEIFY" className="mx-5 mt-12 md:mx-8">
      <div className="relative overflow-hidden rounded-[28px] border border-cobalt/35 bg-panel px-6 py-8 text-center sm:px-10">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: 'radial-gradient(560px 260px at 50% -10%, rgba(52,84,161,0.55), transparent 70%)' }}
        />
        <div className="relative">
          <p className="eyebrow">Share the music</p>
          <h2 className="mt-2 font-display text-[26px] font-semibold leading-tight text-cream sm:text-[32px]">
            Good music is better with friends
          </h2>
          <p className="mx-auto mt-2 max-w-md text-[13.5px] leading-relaxed text-fog">
            Invite your friends to VIBEIFY — free streaming in up to 320 kbps, synced lyrics and smart mixes. No sign-up needed to listen.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button className={chip} onClick={() => shareAppToChannel('whatsapp')}>
              <MessageCircle size={16} className="text-[#25d366]" /> WhatsApp
            </button>
            <button className={chip} onClick={() => shareAppToChannel('telegram')}>
              <Send size={16} className="text-[#37aee2]" /> Telegram
            </button>
            <button className={chip} onClick={() => shareAppToChannel('x')}>
              <Share2 size={16} /> Post
            </button>
            <button className={chip} onClick={() => void shareApp(toast)}>
              <Link2 size={16} className="text-cobalt-bright" /> Copy invite link
            </button>
            {!installed && installEvent && (
              <button
                className="btn-primary flex min-h-[44px] items-center gap-2 rounded-full px-5 text-[13px] font-bold"
                onClick={() => void promptInstall()}
              >
                <Download size={16} /> Install app
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
