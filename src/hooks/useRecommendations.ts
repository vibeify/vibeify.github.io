import { useEffect, useRef, useState } from 'react'
import {
  buildTasteProfile,
  fetchRecommendations,
  getCachedBundle,
  type RecoBundle,
  type TasteProfile,
} from '../services/recommend'
import { useLibrary } from '../store/library'
import { useRecommendation } from '../store/recommendation'
import { useStats } from '../store/stats'
import { scheduleIdle } from '../utils/idle'
import { createDeferredRefresher, tasteRefreshDelayMs } from '../utils/stableInputs.ts'

/**
 * Personalized recommendations for Home/Search.
 *
 * Render-stability rule (Krishna, 2026-12-27: "card ko dobara banna
 * band kardo" + like press froze the page): this hook subscribes to
 * NO store through React. It reads taste inputs via getState() once
 * on mount, and deliberate taste changes (like/follow/playlist/hide)
 * are observed through plain store subscriptions that schedule ONE
 * coalesced rebuild on idle seconds later. A like therefore
 * re-renders only the liked card (its boolean selector) and the
 * sidebar count — Home, its rows and every other card stay exactly
 * as they were, and the bundle on screen never shuffles mid-tap.
 * The refreshed bundle swaps in quietly once it is ready.
 */

function buildProfile(): TasteProfile {
  const lib = useLibrary.getState()
  const reco = useRecommendation.getState()
  const { byArtist, byTrack } = useStats.getState()
  // Personalization off (Settings): history is not used at all —
  // trending-only guest profile. Explicit "Not interested" hides
  // still apply, because that is a direct instruction, not tracking.
  return buildTasteProfile(
    reco.personalized
      ? {
          liked: lib.liked,
          recent: lib.recent,
          followedArtists: lib.followedArtists,
          playlists: lib.playlists,
          savedAlbums: lib.savedAlbums,
          searchHistory: lib.searchHistory,
          notInterested: reco.notInterested,
          tasteArtists: reco.tasteArtists,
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
          savedAlbums: [], searchHistory: [], notInterested: reco.notInterested,
          artistStats: [], trackPlays: {}, trackStats: {},
        },
  )
}

interface RecoState {
  profile: TasteProfile
  bundle: RecoBundle | null
  loading: boolean
}

export function useRecommendations() {
  const [state, setState] = useState<RecoState>(() => {
    const profile = buildProfile()
    const cached = getCachedBundle(profile)
    return { profile, bundle: cached, loading: !cached }
  })
  const stateRef = useRef(state)
  useEffect(() => { stateRef.current = state }, [state])

  useEffect(() => {
    let alive = true
    let generation = 0

    const load = (profile: TasteProfile) => {
      const gen = ++generation
      // Hard cap: loading can never stick on skeletons. If pools hang
      // past 9s the section settles (previous bundle keeps showing,
      // or the row hides) instead of "Loading songs…" forever.
      const cap = setTimeout(() => {
        if (alive && gen === generation) {
          setState((s) => (s.loading ? { ...s, loading: false } : s))
        }
      }, 9000)
      fetchRecommendations(profile)
        .then((bundle) => {
          if (!alive || gen !== generation) return
          setState((s) =>
            s.bundle === bundle && s.profile === profile && !s.loading
              ? s
              : { profile, bundle, loading: false },
          )
        })
        .catch(() => {
          /* sections simply stay hidden; trending rows still carry Home */
        })
        .finally(() => {
          clearTimeout(cap)
          if (alive && gen === generation) {
            setState((s) => (s.loading ? { ...s, loading: false } : s))
          }
        })
    }

    // First load: cached bundle already rendered synchronously above;
    // pool fetching waits for idle so Home's first paint, scroll and
    // buttons never compete with recommendation scoring.
    let cancelFirst: (() => void) | null = null
    if (stateRef.current.bundle) load(stateRef.current.profile)
    else cancelFirst = scheduleIdle(() => { if (alive) load(stateRef.current.profile) }, { timeout: 2500, fallbackDelay: 1200 })

    const refresher = createDeferredRefresher({
      idle: (cb) => scheduleIdle(cb, { timeout: 3000, fallbackDelay: 1500 }),
      run: () => {
        if (!alive) return
        const profile = buildProfile()
        // Fingerprint unchanged (e.g. like+unlike netted out): the
        // bundle on screen is already right — no fetch, no re-render.
        if (profile.fingerprint === stateRef.current.profile.fingerprint) return
        load(profile)
      },
    })

    // Plain subscriptions, not React subscriptions: store writes do
    // not re-render Home/Search at all. Only the deferred refresher
    // above may swap the bundle, seconds later, on idle.
    const unsubLibrary = useLibrary.subscribe((s, prev) => {
      const changed = {
        liked: s.liked !== prev.liked,
        followedArtists: s.followedArtists !== prev.followedArtists,
        playlists: s.playlists !== prev.playlists,
        savedAlbums: s.savedAlbums !== prev.savedAlbums,
      }
      const delay = tasteRefreshDelayMs(changed)
      if (delay) refresher.schedule(delay)
    })
    const unsubReco = useRecommendation.subscribe((s, prev) => {
      const changed = {
        notInterested: s.notInterested !== prev.notInterested,
        tasteArtists: s.tasteArtists !== prev.tasteArtists,
        personalized: s.personalized !== prev.personalized,
      }
      const delay = tasteRefreshDelayMs(changed)
      if (delay) refresher.schedule(delay)
    })

    return () => {
      alive = false
      generation++
      cancelFirst?.()
      refresher.cancel()
      unsubLibrary()
      unsubReco()
    }
    // Mount-only: subscriptions + refresher own all later updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { bundle: state.bundle, loading: state.loading, profile: state.profile }
}
