import { useEffect, useMemo, useState } from 'react'
import {
  buildTasteProfile,
  fetchRecommendations,
  getCachedBundle,
  type RecoBundle,
} from '../services/recommend'
import { useLibrary } from '../store/library'
import { useRecommendation } from '../store/recommendation'
import { useStats } from '../store/stats'

/**
 * Personalized recommendations for Home/Search. Builds the taste profile
 * from library + stats, serves the session cache instantly when present,
 * and refetches only when the taste fingerprint actually changes.
 */
export function useRecommendations() {
  // Deliberate taste signals only. Play-driven data (recent,
  // searchHistory, totalPlays, stats) is NOT subscribed: playing a
  // song pushes recent + records a play, and rebuilding the profile
  // then changed the fingerprint, refetched the bundle and shuffled
  // every Home row — the page visibly "refreshed" on every play.
  // Play-driven data is read fresh via getState() when a deliberate
  // signal (like/follow/playlist/not-interested/taste picker) or a
  // remount rebuilds the profile.
  const liked = useLibrary((s) => s.liked)
  const followedArtists = useLibrary((s) => s.followedArtists)
  const playlists = useLibrary((s) => s.playlists)
  const savedAlbums = useLibrary((s) => s.savedAlbums)
  const personalized = useRecommendation((s) => s.personalized)
  const notInterested = useRecommendation((s) => s.notInterested)
  const tasteArtists = useRecommendation((s) => s.tasteArtists)

  const profile = useMemo(
    () => {
      const { byArtist, byTrack } = useStats.getState()
      const { recent, searchHistory } = useLibrary.getState()
      // Personalization off (Settings): history is not used at all —
      // trending-only guest profile. Explicit "Not interested" hides
      // still apply, because that is a direct instruction, not tracking.
      return buildTasteProfile(
        personalized
          ? {
              liked,
              recent,
              followedArtists,
              playlists,
              savedAlbums,
              searchHistory,
              notInterested,
              tasteArtists,
              artistStats: Object.values(byArtist),
              trackPlays: Object.fromEntries(
                Object.values(byTrack).map((t) => [t.id, t.plays]),
              ),
              trackStats: Object.fromEntries(
                Object.values(byTrack).map((t) => [t.id, { plays: t.plays, seconds: t.seconds }]),
              ),
            }
          : {
              liked: [], recent: [], followedArtists: [], playlists: [],
              savedAlbums: [], searchHistory: [], notInterested,
              artistStats: [], trackPlays: {}, trackStats: {},
            },
      )
    },
    // Play-driven inputs intentionally excluded (see subscription note).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liked, followedArtists, playlists, savedAlbums, personalized, notInterested, tasteArtists],
  )

  const fingerprint = profile.fingerprint
  const [fetched, setFetched] = useState<{ fingerprint: string; bundle: RecoBundle } | null>(
    null,
  )
  const [settledFingerprint, setSettledFingerprint] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    // Hard cap: loading can never stick on skeletons. If pools hang past
    // 9s the section settles (stale bundle below keeps showing, or the
    // row hides) instead of "Loading songs…" forever.
    const cap = setTimeout(() => {
      if (alive) setSettledFingerprint(fingerprint)
    }, 9000)
    // Defer heavy reco pools past first paint; cached bundle shows instantly.
    let idleId = 0
    const kick = () => fetchRecommendations(profile)
      .then((b) => {
        if (alive) setFetched({ fingerprint, bundle: b })
      })
      .catch(() => {
        /* sections simply stay hidden; trending rows still carry Home */
      })
      .finally(() => {
        if (alive) setSettledFingerprint(fingerprint)
      })
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: object) => number }).requestIdleCallback
    if (ric && !getCachedBundle(profile)) idleId = ric(() => { if (alive) kick() }, { timeout: 2500 })
    else kick()
    return () => {
      alive = false
      clearTimeout(cap)
      const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
      if (idleId && cic) cic(idleId)
    }
    // Fingerprint is the real dependency: profile object identity changes
    // on every stats tick, the fingerprint only when taste meaningfully does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fingerprint])

  // Session cache renders instantly; fetched bundle only counts for the
  // fingerprint it was fetched for (no stale personalization flash).
  // Keep the previous bundle on screen while a taste change refetches:
  // fingerprint moves on every new song, and dropping to skeletons each
  // time read as "Made for You stuck loading". Fresh bundle swaps in
  // when it lands; loading only shows when we have nothing at all.
  const bundle = getCachedBundle(profile) ?? fetched?.bundle ?? null
  const loading = !bundle && settledFingerprint !== fingerprint
  return { bundle, loading, profile }
}
