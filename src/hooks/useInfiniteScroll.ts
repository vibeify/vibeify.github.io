import { useCallback, useEffect, useRef, useState } from 'react'
import { searchTracks } from '../services/api/saavn'
import type { Track } from '../types'
import { dedupeTracks } from '../utils/tracks'

export function useInfiniteReveal(total: number, pageSize = 30, resetKey: unknown = '') {
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const [visibleCount, setVisibleCount] = useState(pageSize)
  useEffect(() => { setVisibleCount(pageSize) }, [resetKey, pageSize])
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisibleCount((value) => Math.min(total, value + pageSize))
    }, { rootMargin: '600px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [pageSize, total])
  return { visibleCount: Math.min(visibleCount, total), sentinelRef, hasMore: visibleCount < total }
}

export function useInfiniteScroll<T>(items: T[], pageSize = 30, resetKey: unknown = '') {
  const { visibleCount, sentinelRef, hasMore } = useInfiniteReveal(items.length, pageSize, resetKey)
  return { visible: items.slice(0, visibleCount), sentinelRef, hasMore }
}

export function relatedQueries(query: string, songs: Track[] = [], albums: { artist?: string }[] = []): string[] {
  const base = query.trim()
  if (!base) return []
  const artists = [...new Set([...songs, ...albums].map((item) => item.artist).filter((artist): artist is string => Boolean(artist)))].slice(0, 3)
  const candidates = [`${base} songs`, `${base} new songs`, `${base} hits`, `${base} remix`, ...artists.map((artist) => `${artist} ${base}`), ...artists.map((artist) => `${artist} songs`)]
  return [...new Set(candidates.map((item) => item.trim()).filter((item) => item.toLowerCase() !== base.toLowerCase()))]
}

export function useMoreTracks(seedQueries: string[], initial: Track[], enabled = true) {
  const [tracks, setTracks] = useState<Track[]>([])
  const [loadingMore, setLoadingMore] = useState(false)
  const [canLoadMore, setCanLoadMore] = useState(true)
  const indexRef = useRef(0)
  const loadingRef = useRef(false)
  const queryKey = seedQueries.join('|')
  const initialKey = initial.map((track) => track.id).join(',')
  useEffect(() => { setTracks([]); setCanLoadMore(seedQueries.length > 0); indexRef.current = 0 }, [initialKey, queryKey, seedQueries.length])
  const loadMore = useCallback(async () => {
    if (!enabled || loadingRef.current || indexRef.current >= seedQueries.length) {
      if (indexRef.current >= seedQueries.length) setCanLoadMore(false)
      return
    }
    const nextQuery = seedQueries[indexRef.current++]
    loadingRef.current = true
    setLoadingMore(true)
    try {
      const found = await searchTracks(nextQuery)
      setTracks((prev) => dedupeTracks([...prev, ...found]))
    } catch { /* keep trying the next related query */ }
    loadingRef.current = false
    setLoadingMore(false)
    if (indexRef.current >= seedQueries.length) setCanLoadMore(false)
  }, [enabled, queryKey, seedQueries])
  return { tracks, loadingMore, canLoadMore, loadMore }
}
