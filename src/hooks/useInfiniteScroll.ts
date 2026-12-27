import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Track } from '../types'
import { searchCatalog } from '../services/api/catalog'
import { dedupe, sameSong } from '../utils/format'

/**
 * Infinite scroll primitives.
 *
 * `useInfiniteReveal` progressively reveals an already-loaded list via
 * an IntersectionObserver sentinel (rendering 100 rows at once is the
 * real cost on phones), and asks for more data once everything loaded
 * is visible. `useMoreTracks` fetches those extra rounds from related
 * catalog queries, de-duplicated against what is already on screen and
 * capped so a page can never loop requests forever.
 */

export function useInfiniteReveal({
  total,
  pageSize = 18,
  resetKey,
  canLoadMore = false,
  onLoadMore,
}: {
  total: number
  pageSize?: number
  resetKey: string
  canLoadMore?: boolean
  onLoadMore?: () => void
}) {
  const [state, setState] = useState({ key: resetKey, count: pageSize })
  const count = state.key === resetKey ? state.count : pageSize
  const visibleCount = Math.min(count, total)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const loadMoreRef = useRef(onLoadMore)
  const canRef = useRef(canLoadMore)
  const totalRef = useRef(total)
  useEffect(() => {
    loadMoreRef.current = onLoadMore
    canRef.current = canLoadMore
    totalRef.current = total
  })

  // Side effect (onLoadMore) lives outside the state updater: React may
  // double-invoke updaters, which used to risk duplicate fetch rounds.
  const countRef = useRef(count)
  useEffect(() => { countRef.current = count })
  const reveal = useCallback(() => {
    if (countRef.current < totalRef.current) {
      const next = countRef.current + pageSize
      countRef.current = next
      setState({ key: resetKey, count: next })
    } else if (canRef.current) {
      loadMoreRef.current?.()
    }
  }, [pageSize, resetKey])

  useEffect(() => {
    const el = sentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) reveal()
      },
      { rootMargin: '600px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [reveal, visibleCount, total])

  return {
    visibleCount,
    sentinelRef,
    /** Manual advance (button fallback when IO is unavailable). */
    revealMore: reveal,
    /** Everything loaded is on screen and no more can be fetched. */
    exhausted: visibleCount >= total && !canLoadMore,
    hasMore: visibleCount < total || canLoadMore,
  }
}

const EMPTY_TRACKS: Track[] = []

interface MoreState {
  key: string
  extra: Track[]
  round: number
  loading: boolean
  exhausted: boolean
}

/**
 * Extra catalog rounds for infinite scroll. Each round tries the next
 * related query; a round that adds almost nothing automatically tries
 * one more (bounded), so the sentinel never dead-ends on duplicates.
 * Hard caps: 4 rounds / 160 tracks per page.
 */
export function useMoreTracks({
  base,
  queries,
  resetKey,
  enabled = true,
  exclude = EMPTY_TRACKS,
}: {
  base: Track[]
  queries: string[]
  resetKey: string
  enabled?: boolean
  /** Songs already shown in rows above this feed: extra rounds are
   *  deduped against them and they are never re-shown in the feed. */
  exclude?: Track[]
}) {
  const [state, setState] = useState<MoreState>({
    key: resetKey, extra: [], round: 0, loading: false, exhausted: false,
  })
  const current: MoreState =
    state.key === resetKey
      ? state
      : { key: resetKey, extra: [], round: 0, loading: false, exhausted: false }
  const seq = useRef(0)
  const baseRef = useRef(base)
  const queriesRef = useRef(queries)
  const excludeRef = useRef(exclude)
  useEffect(() => {
    baseRef.current = base
    queriesRef.current = queries
    excludeRef.current = exclude
  })

  useEffect(() => () => { seq.current += 1 }, [resetKey])

  const stateRef = useRef(current)
  useEffect(() => {
    stateRef.current = current
  })

  const loadMore = useCallback(() => {
    const cur = stateRef.current
    if (!enabled || cur.loading || cur.exhausted || cur.round >= queriesRef.current.length + 4) return
    const mySeq = ++seq.current
    setState({ ...cur, loading: true })
    void (async () => {
      let round = cur.round
      let extra = cur.extra
      // At most two catalog queries per scroll trigger.
      for (let tries = 0; tries < 2 && round < queriesRef.current.length + 4; tries++) {
        const query = queriesRef.current[round] ?? queriesRef.current[0] ?? ''
        round += 1
        try {
          // Each round also paginates the free Deezer catalog
          // (index=round*50) so scrolling keeps finding new songs.
          // iTunes+Deezer only (Deezer paginates by round).
          const found = await searchCatalog(query, round).catch(() => [] as Track[])
          if (seq.current !== mySeq) return
          const seed = dedupe([...excludeRef.current, ...baseRef.current])
          const merged = dedupe([...seed, ...extra, ...found])
          const added = merged.length - seed.length - extra.length
          extra = merged.slice(seed.length)
          if (added >= 4) break
        } catch {
          if (seq.current !== mySeq) return
          // A failed round is not fatal: the next scroll trigger
          // retries with the following query instead of erroring.
          break
        }
      }
      if (seq.current !== mySeq) return
      const total = baseRef.current.length + extra.length
      setState({
        key: resetKey,
        extra,
        round,
        loading: false,
        exhausted: round >= queriesRef.current.length + 4 || total >= 240,
      })
    })()
  }, [enabled, resetKey])

  // dedupe is O(n^2) sameSong (regex-heavy normTitle per comparison):
  // at the 240-track cap that is ~29k comparisons, so it must never run
  // on an unrelated re-render (typing, reveal, player state).
  const extra = current.extra
  const tracks = useMemo(
    () =>
      // Base alone must dedupe too: before the first extra round the
      // raw base (with its copies) was shown as-is.
      dedupe(extra.length ? [...base, ...extra] : base).filter(
        (t) => !exclude.some((x) => sameSong(x, t)),
      ),
    [base, extra, exclude],
  )
  return {
    tracks,
    loadMore,
    loadingMore: current.loading,
    canLoadMore:
      enabled && !current.exhausted && current.round < queries.length + 4 && tracks.length < 240,
  }
}

/** Related-query ladder for a seed query, de-duplicated and capped. */
export function relatedQueries(seed: string): string[] {
  const q = seed.trim()
  if (!q) return []
  const candidates = [
    `${q} songs`,
    `best of ${q}`,
    `${q} hits`,
    `${q} new songs`,
  ]
  const seen = new Set([q.toLowerCase()])
  return candidates.filter((c) => {
    const k = c.toLowerCase()
    if (seen.has(k) || c.length > 120) return false
    seen.add(k)
    return true
  })
}
