/**
 * Stale-chunk recovery: after a deploy, an already-open tab can ask
 * for a hashed chunk that no longer exists on the host. The dynamic
 * import rejects and React.lazy surfaces the global error screen
 * ("Something went wrong") even though a plain reload fixes it.
 * Recovery: retry the import once (transient network), then reload
 * the page at most once per minute (sessionStorage timestamp) so a
 * genuinely broken deploy can never loop.
 */
const RELOAD_KEY = 'vibeify-chunk-reload-at'
export const CHUNK_RELOAD_WINDOW_MS = 60_000

export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '')
  return /chunkloaderror|loading chunk|failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i.test(
    msg,
  )
}

export function shouldAutoReload(
  lastReloadAt: number | null,
  now: number,
  windowMs = CHUNK_RELOAD_WINDOW_MS,
): boolean {
  return lastReloadAt === null || !Number.isFinite(lastReloadAt) || now - lastReloadAt >= windowMs
}

function reloadOnceForChunk(): boolean {
  try {
    const raw = sessionStorage.getItem(RELOAD_KEY)
    const last = raw === null ? null : Number(raw)
    if (!shouldAutoReload(last, Date.now())) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  } catch {
    // Storage unavailable (private mode): still reload once per call
    // site; the import retry above already failed twice by then.
  }
  window.location.reload()
  return true
}

/** Wrap a lazy-route loader with retry + one guarded auto-reload. */
export function resilientLoader<T>(load: () => Promise<T>): () => Promise<T> {
  return async () => {
    try {
      return await load()
    } catch (first) {
      // Transient network blip: one short-delay retry.
      await new Promise((r) => setTimeout(r, 400))
      try {
        return await load()
      } catch (second) {
        if (isChunkLoadError(second) || isChunkLoadError(first)) {
          if (reloadOnceForChunk()) {
            // Page is reloading; keep Suspense pending meanwhile.
            return new Promise<T>(() => {})
          }
        }
        throw second
      }
    }
  }
}

/** ErrorBoundary hook: auto-reload once for chunk errors. */
export function recoverFromChunkError(error: unknown): boolean {
  if (!isChunkLoadError(error)) return false
  return reloadOnceForChunk()
}
