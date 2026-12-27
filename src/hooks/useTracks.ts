import { useCallback, useEffect, useMemo, useState } from 'react'
import { hideUnplayable } from '../utils/format'
import { useUnplayableTick } from './useUnplayable'
import type { Track } from '../types'
import { friendlyApiError, isAbortError, searchRich } from '../services/api/saavn'

interface TracksState {
  key: string
  tracks: Track[]
  loading: boolean
  error: string | null
}

export function useTracks(query: string, min = 14, delayMs = 0) {
  const [nonce, setNonce] = useState(0)
  const key = `${query}|${min}|${nonce}`
  const [state, setState] = useState<TracksState>({
    key,
    tracks: [],
    loading: true,
    error: null,
  })

  useEffect(() => {
    // Empty query must not search: searchRich would widen "" into
    // "best of " / " songs" filler queries and show random results.
    if (!query.trim()) return
    const ctrl = new AbortController()
    // Stagger: Home rows below fold fetch after first paint/idle so
    // buttons/scroll stay responsive (was all rows + reco at once).
    const start = () => searchRich(query, min, ctrl.signal)
      .then((t) => {
        if (!ctrl.signal.aborted) {
          setState({ key, tracks: t, loading: false, error: null })
        }
      })
      .catch((e: unknown) => {
        // Aborts (navigation/new query) are not errors — never show them.
        if (!ctrl.signal.aborted && !isAbortError(e)) {
          setState((prev) => ({
            key,
            tracks: prev.key === key ? prev.tracks : [],
            loading: false,
            error: friendlyApiError(e),
          }))
        }
      })
    const timer = delayMs > 0 ? setTimeout(() => { if (!ctrl.signal.aborted) start() }, delayMs) : (start(), undefined)
    return () => { if (timer) clearTimeout(timer); ctrl.abort() }
  }, [query, min, nonce, key, delayMs])

  // Derive loading from key mismatch instead of setState-in-effect:
  // a new query is "loading" until its own request settles.
  const current = !query.trim()
    ? { key, tracks: [] as Track[], loading: false, error: null }
    : state.key === key
      ? state
      : { key, tracks: state.tracks, loading: true, error: null }
  const unplayableTick = useUnplayableTick()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- tick drops newly-unresolvable songs live
  const visibleTracks = useMemo(() => hideUnplayable(current.tracks), [current.tracks, unplayableTick])
  return {
    tracks: visibleTracks,
    loading: current.loading,
    error: current.error,
    // Stable identity so memoized sections receiving retry can skip renders.
    retry: useCallback(() => setNonce((n) => n + 1), []),
  }
}
