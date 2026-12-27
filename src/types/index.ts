export interface Track {
  id: string
  title: string
  artist: string
  duration: number
  artwork: string
  /** Album-cover variant from the API, when it differs from `artwork`.
   *  Used to break up rows where many tracks share one generic poster. */
  albumArtwork?: string
  /** Artist this track was surfaced for (search ranking / artist page).
   *  Kept so credit lines show them first instead of truncating them away. */
  primaryArtist?: string
  /** Album/collection the catalog credits this recording to. Playback
   *  matching uses it to separate same-title songs from different
   *  albums; undefined = catalog did not state one. */
  album?: string
  /** Catalog source. External (iTunes/Deezer) tracks resolve playback
   *  through Saavn by title+artist; absent = Saavn-native. */
  source?: 'saavn' | 'itunes' | 'deezer' | 'audius' | 'musicbrainz'
  /** 30s preview, last-resort playback fallback for external tracks. */
  previewUrl?: string
  /** Explicit-lyrics flag when the catalog states it (iTunes/Deezer).
   *  Undefined = unknown; matching never guesses it either way. */
  explicit?: boolean
  /** Release year when the catalog states it (iTunes/Deezer/Audius/
   *  MusicBrainz). Undefined = unknown; freshness sorting never guesses. */
  releaseYear?: number
}

export interface Album {
  key: string
  title: string
  artist: string
  artwork: string
  tracks: Track[]
}

export interface Artist {
  name: string
  // No artwork field on purpose: track posters must never stand in for an
  // artist photo. ArtistAvatar resolves a real photo by name instead.
  tracks: Track[]
}

export interface Playlist {
  id: string
  name: string
  description: string
  tracks: Track[]
  createdAt: number
}

export type RepeatMode = 'off' | 'all' | 'one'
