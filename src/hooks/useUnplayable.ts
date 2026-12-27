import { useEffect, useState } from 'react'
import { UNRESOLVABLE_EVENT } from '../utils/format'

/**
 * Re-render tick when a song is marked/cleared unresolvable, so an
 * already-open listing (artist profile, search, Home row) drops the
 * dead song immediately instead of on the next navigation. Pair with
 * hideUnplayable() in the memo that builds the visible list.
 */
export function useUnplayableTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick((t) => t + 1)
    window.addEventListener(UNRESOLVABLE_EVENT, bump)
    return () => window.removeEventListener(UNRESOLVABLE_EVENT, bump)
  }, [])
  return tick
}
