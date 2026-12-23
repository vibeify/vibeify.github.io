import type { Playlist, Track } from '../types'
import { sanitizeTracks } from '../utils/format'

export interface ImportedPlaylist {
  name: string
  description: string
  tracks: Track[]
}

const MAX_PLAYLISTS = 50
const MAX_TRACKS = 500

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'playlist'

export function exportPlaylist(p: Playlist) {
  downloadJson(`vibeify-${slug(p.name)}.json`, {
    app: 'VIBEIFY',
    kind: 'playlist',
    version: 1,
    exportedAt: new Date().toISOString(),
    playlist: { name: p.name, description: p.description, tracks: p.tracks },
  })
}

/** Full personal-data export (library + stats + settings snapshot). */
export function exportUserData(data: Record<string, unknown>) {
  downloadJson('vibeify-my-data.json', {
    app: 'VIBEIFY',
    kind: 'user-data',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...data,
  })
}

export function exportAllPlaylists(playlists: Playlist[]) {
  downloadJson('vibeify-playlists.json', {
    app: 'VIBEIFY',
    kind: 'playlists',
    version: 1,
    exportedAt: new Date().toISOString(),
    playlists: playlists.map((p) => ({ name: p.name, description: p.description, tracks: p.tracks })),
  })
}

/** Parse + validate an imported file. Accepts our export shapes and a bare
 *  {name, tracks} / [tracks] so files from elsewhere still work. Every
 *  track is sanitized; counts are capped. Throws with a friendly message. */
export function parsePlaylistImport(text: string): ImportedPlaylist[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON.')
  }
  const one = (v: unknown): ImportedPlaylist | null => {
    if (!v || typeof v !== 'object') return null
    const o = v as Record<string, unknown>
    const tracks = sanitizeTracks(o.tracks)
      .filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)
      .slice(0, MAX_TRACKS)
    if (!tracks.length) return null
    return {
      name: (typeof o.name === 'string' && o.name.trim() ? o.name.trim() : 'Imported playlist').slice(0, 80),
      description: (typeof o.description === 'string' ? o.description : '').slice(0, 300),
      tracks,
    }
  }
  let list: ImportedPlaylist[] = []
  if (Array.isArray(data)) {
    const tracks = sanitizeTracks(data).slice(0, MAX_TRACKS)
    if (tracks.length) list = [{ name: 'Imported playlist', description: '', tracks }]
    else list = data.map(one).filter((x): x is ImportedPlaylist => !!x)
  } else if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    if (Array.isArray(o.playlists)) list = o.playlists.map(one).filter((x): x is ImportedPlaylist => !!x)
    else if (o.playlist) list = [one(o.playlist)].filter((x): x is ImportedPlaylist => !!x)
    else list = [one(o)].filter((x): x is ImportedPlaylist => !!x)
  }
  list = list.slice(0, MAX_PLAYLISTS)
  if (!list.length) throw new Error('No valid songs found in that file.')
  return list
}
