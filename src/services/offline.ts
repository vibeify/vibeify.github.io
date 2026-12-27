import { create } from 'zustand'
import { safeHttpsUrl } from '../utils/validate'
import { persist } from 'zustand/middleware'
import type { Track } from '../types'
import { getStreamUrl } from './api/saavn'
import { getCachedAudio } from './audioCache'
import { QUALITY_KBPS, useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { cleanTitle } from '../utils/format'
import { safeJSONStorage } from '../utils/storage'

/**
 * Offline downloads — songs saved into Cache Storage on this device,
 * playable with no network, for every listener. (The file Download
 * button keeps its separate admin / download-for-all gate.)
 * Audio bytes live in the cache; this store only keeps metadata.
 */
const CACHE_NAME = 'vibeify-offline-v1'
const audioKey = (id: string) => `/__offline__/audio/${encodeURIComponent(id)}`
const artKey = (id: string) => `/__offline__/art/${encodeURIComponent(id)}`

export interface OfflineItem {
  track: Track
  size: number
  savedAt: number
}

interface OfflineState {
  items: Record<string, OfflineItem>
  /** id -> 0..1 progress, -1 = working (size unknown). Not persisted. */
  downloading: Record<string, number>
  isSaved: (id: string) => boolean
}

export const useOffline = create<OfflineState>()(
  persist(
    (_set, get) => ({
      items: {},
      downloading: {},
      isSaved: (id) => Boolean(get().items[id]),
    }),
    {
      name: 'vibeify-offline',
      storage: safeJSONStorage(),
      partialize: (s) => ({ items: s.items }) as OfflineState,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<OfflineState>
        const items: Record<string, OfflineItem> = {}
        if (p.items && typeof p.items === 'object') {
          for (const [id, item] of Object.entries(p.items)) {
            if (item?.track?.id === id && Number.isFinite(item.size)) items[id] = item
          }
        }
        return { ...current, items, downloading: {} }
      },
    },
  ),
)

export function canSaveOffline(): boolean {
  // Saving offline (device-cache playback) is for every listener — it
  // was hidden behind the admin/download gate, so nobody could find it
  // in the song menu. Only the file Download stays admin-gated.
  return offlineSupported()
}

export const offlineSupported = () =>
  typeof window !== 'undefined' && 'caches' in window

export function fmtMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  const mb = bytes / (1024 * 1024)
  return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`
}

async function fetchWithProgress(
  url: string,
  onProgress: (p: number) => void,
): Promise<Blob> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 180_000)
  try {
    const res = await fetch(url, { referrerPolicy: 'no-referrer', signal: ctrl.signal })
    if (!res.ok) throw new Error('offline download failed')
    const type = res.headers.get('content-type') || ''
    if (/text\/html/i.test(type)) throw new Error('not audio')
    const total = Number(res.headers.get('content-length')) || 0
    if (!res.body || !total) {
      onProgress(-1)
      return await res.blob()
    }
    const reader = res.body.getReader()
    const chunks: BlobPart[] = []
    let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value as BlobPart)
        received += value.byteLength
        onProgress(Math.min(1, received / total))
      }
    }
    return new Blob(chunks, { type: type || 'audio/mp4' })
  } finally {
    clearTimeout(timer)
  }
}

export async function saveOffline(track: Track): Promise<void> {
  const toast = useUi.getState().toast
  if (!canSaveOffline()) return
  if (!offlineSupported()) {
    toast('Offline downloads are not supported in this browser')
    return
  }
  const { items, downloading } = useOffline.getState()
  if (items[track.id]) {
    toast('Already saved offline')
    return
  }
  if (downloading[track.id] != null) return
  useOffline.setState((s) => ({ downloading: { ...s.downloading, [track.id]: 0 } }))
  try {
    // Ask the browser to keep our cache (best effort, no prompt on most).
    void navigator.storage?.persist?.().catch(() => false)
    // Cache-first: audio already on this device (played-song cache)
    // saves offline with ZERO Cloudflare API calls.
    const cached = await getCachedAudio(track.id).catch(() => null)
    const kbps = QUALITY_KBPS[useSettings.getState().audioQuality]
    const url = cached
      ? null
      : safeHttpsUrl(await getStreamUrl(track.id, false, kbps, 3, 10000, false, 'playback', track), 4096)
    if (!cached && !url) throw new Error('offline download failed')
    const blob = cached ? cached.blob : await fetchWithProgress(url as string, (p) =>
      useOffline.setState((s) =>
        s.downloading[track.id] == null
          ? s
          : { downloading: { ...s.downloading, [track.id]: p } },
      ),
    )
    if (!blob.size) throw new Error('empty download')
    const cache = await caches.open(CACHE_NAME)
    await cache.put(
      audioKey(track.id),
      new Response(blob, {
        headers: { 'content-type': blob.type || 'audio/mp4', 'content-length': String(blob.size) },
      }),
    )
    // Artwork too, so the Downloaded list looks right with no network.
    if (track.artwork) {
      try {
        const artUrl = safeHttpsUrl(track.artwork)
        if (!artUrl) throw new Error('no artwork')
        const art = await fetch(artUrl, { referrerPolicy: 'no-referrer' })
        if (art.ok) await cache.put(artKey(track.id), art.clone())
      } catch { /* artwork is a bonus, never fail the song for it */ }
    }
    useOffline.setState((s) => ({
      items: { ...s.items, [track.id]: { track, size: blob.size, savedAt: Date.now() } },
    }))
    toast(`Saved offline · ${cleanTitle(track.title)}`)
  } catch {
    toast(
      navigator.onLine === false
        ? 'You are offline. Connect to save songs.'
        : 'Could not save offline — try again',
    )
  } finally {
    useOffline.setState((s) => {
      const downloading = { ...s.downloading }
      delete downloading[track.id]
      return { downloading }
    })
  }
}

export async function removeOffline(id: string): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME)
    await cache.delete(audioKey(id))
    await cache.delete(artKey(id))
  } catch { /* metadata removal below still applies */ }
  useOffline.setState((s) => {
    const items = { ...s.items }
    delete items[id]
    return { items }
  })
  useUi.getState().toast('Removed offline download')
}

export async function clearAllOffline(): Promise<void> {
  try {
    await caches.delete(CACHE_NAME)
  } catch { /* ignore */ }
  useOffline.setState({ items: {} })
  useUi.getState().toast('All offline downloads removed')
}

/** Object URL for a saved song, or null. Caller owns revoking it. */
export async function getOfflineUrl(id: string): Promise<string | null> {
  if (!offlineSupported()) return null
  try {
    if (useOffline.getState().items[id]) {
      const cache = await caches.open(CACHE_NAME)
      const res = await cache.match(audioKey(id))
      if (res) {
        const blob = await res.blob()
        if (blob.size) return URL.createObjectURL(blob)
      }
    }
    // Played-song cache: replay with zero network / zero API calls.
    const cached = await getCachedAudio(id).catch(() => null)
    if (cached?.source === 'playcache') return URL.createObjectURL(cached.blob)
    return null
  } catch {
    return null
  }
}

export async function getOfflineArtworkUrl(id: string): Promise<string | null> {
  if (!offlineSupported()) return null
  try {
    const cache = await caches.open(CACHE_NAME)
    const res = await cache.match(artKey(id))
    if (!res) return null
    const blob = await res.blob()
    return blob.size ? URL.createObjectURL(blob) : null
  } catch {
    return null
  }
}

/**
 * Drop metadata whose audio the browser evicted, so the Downloaded
 * list never promises a song that is no longer on the device.
 */
export async function reconcileOffline(): Promise<void> {
  if (!offlineSupported()) return
  const ids = Object.keys(useOffline.getState().items)
  if (!ids.length) return
  try {
    const cache = await caches.open(CACHE_NAME)
    const missing: string[] = []
    for (const id of ids) {
      if (!(await cache.match(audioKey(id)))) missing.push(id)
    }
    if (missing.length) {
      useOffline.setState((s) => {
        const items = { ...s.items }
        for (const id of missing) delete items[id]
        return { items }
      })
    }
  } catch { /* keep metadata; playback falls back to streaming */ }
}
