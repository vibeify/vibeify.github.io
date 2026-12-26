import { AnimatePresence, motion } from 'framer-motion'
import { Crown, Music2, Share2, Sparkles, X } from 'lucide-react'
import { useModalFocus } from '../../hooks/useModalFocus'
import { fmtListening, topArtists, topTracks, useStats } from '../../store/stats'
import { useUi } from '../../store/ui'
import { cleanTitle, displayArtist } from '../../utils/format'
import { shareWrappedCard } from '../../utils/share'
import { Artwork } from './Artwork'

/** Your VIBEIFY Wrapped — listening stats as one premium, shareable card. */
export function WrappedModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const stats = useStats()
  const toast = useUi((s) => s.toast)
  const panelRef = useModalFocus<HTMLDivElement>(open, onClose)
  const tracks = topTracks(stats, 5)
  const artists = topArtists(stats, 3)
  const minutes = Math.round(stats.totalSeconds / 60)
  const topTrack = tracks[0]

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[90] grid place-items-end bg-black/70 backdrop-blur-sm sm:place-items-center sm:p-4"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Your VIBEIFY Wrapped"
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            initial={{ y: 48, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 32, opacity: 0 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className="modal-scroll relative max-h-[calc(100dvh-0.5rem)] w-full max-w-md overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-[28px] border player-dark border-line bg-[linear-gradient(165deg,#26355c,#171817_62%)] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl shadow-black/70 sm:max-h-[calc(100dvh-2rem)] sm:rounded-[28px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div aria-hidden className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-cobalt-bright/30 blur-[90px]" />
            <div className="relative">
              <div className="flex items-start justify-between">
                <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.28em] text-[#8fb0e8]">
                  <Sparkles size={14} /> My VIBEIFY Wrapped
                </p>
                <button className="icon-btn -mr-2 -mt-2 h-11 w-11 flex-none" onClick={onClose} aria-label="Close Wrapped">
                  <X size={19} />
                </button>
              </div>

              <p className="mt-4 font-display text-[64px] font-semibold leading-none text-cream">
                {minutes.toLocaleString('en-IN')}
                <span className="ml-2 text-[20px] font-semibold text-fog">minutes</span>
              </p>
              <p className="mt-2 text-[14px] text-fog">
                {stats.totalPlays.toLocaleString('en-IN')} songs played · {fmtListening(stats.totalSeconds)} of music
              </p>

              {artists[0] && (
                <div className="mt-7 rounded-3xl border border-white/10 bg-white/[0.05] p-4">
                  <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.24em] text-[#8fb0e8]">
                    <Crown size={14} /> Top artist
                  </p>
                  <p className="mt-2 truncate text-[26px] font-extrabold tracking-[-0.02em] text-cream">
                    {artists[0].name}
                  </p>
                  <p className="mt-0.5 text-[13px] text-fog">
                    {artists[0].plays} {artists[0].plays === 1 ? 'play' : 'plays'} · {fmtListening(artists[0].seconds)}
                    {artists[1] ? ` · then ${artists[1].name}` : ''}
                    {artists[2] ? `, ${artists[2].name}` : ''}
                  </p>
                </div>
              )}

              {tracks.length > 0 && (
                <div className="mt-6">
                  <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.24em] text-[#8fb0e8]">
                    <Music2 size={14} /> Top songs
                  </p>
                  <div className="mt-3 space-y-1">
                    {tracks.map((t, i) => (
                      <div key={t.id} className="flex min-h-[52px] items-center gap-3 rounded-2xl px-2 py-1.5 transition hover:bg-white/[0.05]">
                        <span className="w-6 flex-none text-center font-display text-[18px] font-semibold text-[#8fb0e8]">{i + 1}</span>
                        {t.artwork ? (
                          <Artwork src={t.artwork} className="h-11 w-11 flex-none rounded-lg object-cover" />
                        ) : (
                          <span className="grid h-11 w-11 flex-none place-items-center rounded-lg bg-ink font-display text-fog">V</span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-semibold text-cream">{cleanTitle(t.title)}</span>
                          <span className="block truncate text-[12px] text-fog">{displayArtist(t.artist)}</span>
                        </span>
                        <span className="flex-none text-[12px] font-semibold tabular-nums text-fog">
                          {t.plays} {t.plays === 1 ? 'play' : 'plays'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {topTrack && (
                <p className="mt-5 text-center text-[13px] leading-relaxed text-fog">
                  On repeat: <span className="font-semibold text-cream">“{cleanTitle(topTrack.title)}”</span>
                </p>
              )}

              <button
                className="btn-cobalt mt-6 flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-full px-6 text-sm font-bold"
                onClick={() =>
                  void shareWrappedCard(
                    {
                      minutes,
                      plays: stats.totalPlays,
                      topArtist: artists[0]?.name ?? '',
                      topTracks: tracks.map((t) => ({ title: t.title, artist: t.artist, plays: t.plays })),
                    },
                    toast,
                  )
                }
              >
                <Share2 size={17} /> Share my Wrapped
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
