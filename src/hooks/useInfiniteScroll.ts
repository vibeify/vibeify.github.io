import { useEffect, useRef, useState } from 'react'
import { searchTracks } from '../services/api/saavn'
import type { Track } from '../types'
import { dedupeTracks } from '../utils/tracks'

export function useInfiniteScroll<T>(items: T[], pageSize = 30, resetKey: unknown = '') {
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const [count, setCount] = useState(pageSize)
  useEffect(() => { setCount(pageSize) }, [resetKey, pageSize])
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setCount((value) => Math.min(items.length, value + pageSize))
    }, { rootMargin: '600px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [items.length, pageSize])
  const visibleCount = Math.min(count, items.length)
  return { visible: items.slice(0, visibleCount), sentinelRef, hasMore: visibleCount < items.length }
}

export function useInfiniteReveal<T>(items: T[], pageSize = 30, resetKey: unknown = '') {
  return useInfiniteScroll(items, pageSize, resetKey)
}

export function relatedQueries(query: string, tracks: Track[] = []): string[] {
  const base = query.trim()
  if (!base) return []
  const artists = [...new Set(tracks.map((track) => track.artist).filter(Boolean))].slice(0, 3)
  const candidates = [
    `${base} songs`, `${base} new songs`, `${base} hits`, `${base} remix`,
    ...artists.map((artist) => `${artist} ${base}`),
    ...artists.map((artist) => `${artist} songs`),
  ]
  return [...new Set(candidates.map((item) => item.trim()).filter((item) => item.toLowerCase() !== base.toLowerCase()))]
}

export function useMoreTracks(query: string, initial: Track[], enabled = true) {
  const [extra, setExtra] = useState<Track[]>([])
  const [loadingMore, setLoadingMore] = useState(false)
  const [exhausted, setExhausted] = useState(false)
  const indexRef = useRef(0)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const initialKey = initial.map((track) => track.id).join(',')
  useEffect(() => { setExtra([]); setExhausted(false); indexRef.current = 0 }, [query, initialKey])
  useEffect(() => {
    if (!enabled || exhausted || !query.trim()) return
    const el = sentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    let cancelled = false
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting) || loadingMore) return
      const queries = relatedQueries(query, initial)
      if (indexRef.current >= queries.length) { setExhausted(true); return }
      const nextQuery = queries[indexRef.current++]
      setLoadingMore(true)
      searchTracks(nextQuery)
        .then((tracks) => { if (!cancelled) setExtra((prev) => dedupeTracks([...prev, ...tracks])) })
        .catch(() => { if (indexRef.current >= queries.length) setExhausted(true) })
        .finally(() => { if (!cancelled) setLoadingMore(false) })
    }, { rootMargin: '700px' })
    observer.observe(el)
    return () => { cancelled = true; observer.disconnect() }
  }, [enabled, exhausted, initial, loadingMore, query])
  return { extra, sentinelRef, loadingMore, exhausted, hasMore: !exhausted }
}
