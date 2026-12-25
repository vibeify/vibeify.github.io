import { useCallback, useEffect, useRef, useState } from 'react'
import { searchTracks } from '../services/api/saavn'
import type { Track } from '../types'
import { dedupeTracks } from '../utils/tracks'

type RevealOptions = {
  total: number
  pageSize?: number
  resetKey?: unknown
  canLoadMore?: boolean
  onLoadMore?: () => void
}

export function useInfiniteReveal(options: RevealOptions): { visibleCount: number; sentinelRef: React.RefObject<HTMLDivElement | null>; hasMore: boolean; exhausted: boolean }
export function useInfiniteReveal(total: number, pageSize?: number, resetKey?: unknown): { visibleCount: number; sentinelRef: React.RefObject<HTMLDivElement | null>; hasMore: boolean; exhausted: boolean }
export function useInfiniteReveal(arg: number | RevealOptions, pageSizeArg = 30, resetKeyArg: unknown = '') {
  const total = typeof arg === 'number' ? arg : arg.total
  const pageSize = typeof arg === 'number' ? pageSizeArg : (arg.pageSize ?? 30)
  const resetKey = typeof arg === 'number' ? resetKeyArg : (arg.resetKey ?? '')
  const canLoadMore = typeof arg === 'number' ? false : !!arg.canLoadMore
  const onLoadMore = typeof arg === 'number' ? undefined : arg.onLoadMore
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const loadRef = useRef(onLoadMore)
  loadRef.current = onLoadMore
  useEffect(() => { setVisibleCount(pageSize) }, [resetKey, pageSize])
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      setVisibleCount((value) => {
        if (value < total) return Math.min(total, value + pageSize)
        if (canLoadMore) loadRef.current?.()
        return value
      })
    }, { rootMargin: '600px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [pageSize, total, canLoadMore])
  const shown = Math.min(visibleCount, total)
  return { visibleCount: shown, sentinelRef, hasMore: shown < total || canLoadMore, exhausted: shown >= total && !canLoadMore }
}

export function useInfiniteScroll<T>(items: T[], pageSize = 30, resetKey: unknown = '') {
  const { visibleCount, sentinelRef, hasMore, exhausted } = useInfiniteReveal(items.length, pageSize, resetKey)
  return { visible: items.slice(0, visibleCount), visibleCount, sentinelRef, hasMore, exhausted }
}

export function relatedQueries(query: string, songs: Track[] = [], albums: { artist?: string }[] = []): string[] {
  const base = query.trim()
  if (!base) return []
  const artists = [...new Set([...songs, ...albums].map((item) => item.artist).filter((artist): artist is string => !!artist))].slice(0, 4)
  const candidates = [`${base} songs`, `${base} new songs`, `${base} hits`, `${base} remix`, ...artists.map((artist) => `${artist} songs`)]
  return [...new Set(candidates.map((item) => item.trim()).filter((item) => item.toLowerCase() !== base.toLowerCase()))]
}

type MoreOptions = { base?: Track[]; queries?: string[]; resetKey?: unknown; enabled?: boolean }

export function useMoreTracks(options: MoreOptions): { tracks: Track[]; loadingMore: boolean; canLoadMore: boolean; loadMore: () => void }
export function useMoreTracks(seedQueries: string[], initial: Track[], enabled?: boolean): { tracks: Track[]; loadingMore: boolean; canLoadMore: boolean; loadMore: () => void }
export function useMoreTracks(arg: string[] | MoreOptions, initial: Track[] = [], enabledArg = true) {
  const queries = Array.isArray(arg) ? arg : (arg.queries ?? [])
  const base = Array.isArray(arg) ? initial : (arg.base ?? [])
  const enabled = Array.isArray(arg) ? enabledArg : (arg.enabled ?? true)
  const resetKey = Array.isArray(arg) ? queries.join('|') : (arg.resetKey ?? queries.join('|'))
  const [extra, setExtra] = useState<Track[]>([])
  const [round, setRound] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const busy = useRef(false)
  useEffect(() => { setExtra([]); setRound(0); busy.current = false }, [resetKey])
  const canLoadMore = enabled && round < queries.length
  const loadMore = useCallback(() => {
    if (!enabled || busy.current || round >= queries.length) return
    busy.current = true
    setLoadingMore(true)
    const query = queries[round]
    searchTracks(query)
      .then((found) => { setExtra((prev) => dedupeTracks([...prev, ...found])); setRound((value) => value + 1) })
      .catch(() => { setRound((value) => value + 1) })
      .finally(() => { busy.current = false; setLoadingMore(false) })
  }, [enabled, queries, round])
  return { tracks: dedupeTracks([...base, ...extra]), loadingMore, canLoadMore, loadMore }
}
