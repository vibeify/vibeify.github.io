/**
 * Rows stay stable mid-view (Krishna: page par song change nahi hone
 * chahiye). A song marked unresolvable while this page is open is
 * hidden on NEXT navigation by hideUnplayable() in the list memo —
 * it never vanishes/shuffles the page under the listener.
 */
export function useUnplayableTick(): number {
  return 0
}
