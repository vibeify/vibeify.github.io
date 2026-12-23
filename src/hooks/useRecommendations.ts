import { useEffect, useMemo, useState } from 'react'
import {
  buildTasteProfile,
  fetchRecommendations,
  getCachedBundle,
  type RecoBundle,
} from '../services/recommend'
import { useLibrary } from '../store/library'
import { useStats } from '../store/stats'

/**
 * Personalized recommendations for Home/Search. Builds the taste profile
 * from library + stats, serves the session cache instantly when present,
 * and refetches only when the taste fingerprint actually changes.
 */
export function useRecommendations() {
  const liked = useLibrary((s) => s.liked)
  const recent = useLibrary((s) => s.recent)
  const followedArtists = useLibrary((s) => s.followedArtists)
  const playlists = useLibrary((s) => s.playlists)
  const savedAlbums = useLibrary((s) => s.savedAlbums)
  const byArtist = useStats((s) => s.byArtist)
  const byTrack = useStats((s) => s.byTrack)

  const profile = useMemo(
    () =>
      buildTasteProfile({
        liked,
        recent,
        followedArtists,
        playlists,
        savedAlbums,
        artistStats: Object.values(byArtist),
        trackPlays: Object.fromEntries(
          Object.values(byTrack).map((t) => [t.id, t.plays]),
        ),
      }),
    [liked, recent, followedArtists, playlists, savedAlbums, byArtist, byTrack],
  )

  const [bundle, setBundle] = useState<RecoBundle | null>(() => getCachedBundle(profile))
  const [loading, setLoading] = useState(!bundle)

  useEffect(() => {
    let alive = true
    const cached = getCachedBundle(profile)
    if (cached) {
      setBundle(cached)
      setLoading(false)
    } else {
      setLoading(true)
    }
    fetchRecommendations(profile)
      .then((b) => {
        if (alive) setBundle(b)
      })
      .catch(() => {
        /* sections simply stay hidden; trending rows still carry Home */
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
    // Fingerprint is the real dependency: profile object identity changes
    // on every stats tick, the fingerprint only when taste meaningfully does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.fingerprint])

  return { bundle, loading, profile }
}
