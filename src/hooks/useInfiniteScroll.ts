import { useEffect, useRef, useState } from 'react'

export function useInfiniteScroll<T>(items: T[], pageSize = 30, resetKey: unknown = '') {
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const countRef = useRef(pageSize)
  const [, force] = useState(0)
  useEffect(() => { countRef.current = pageSize }, [resetKey, pageSize])
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && countRef.current < items.length) {
        countRef.current = Math.min(items.length, countRef.current + pageSize)
        force((value) => value + 1)
      }
    }, { rootMargin: '600px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [items.length, pageSize])
  const visibleCount = Math.min(countRef.current, items.length)
  return { visible: items.slice(0, visibleCount), sentinelRef, hasMore: visibleCount < items.length }
}
