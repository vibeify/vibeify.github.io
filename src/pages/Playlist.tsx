import { Check, Download, Pencil, Play, Shuffle, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { PlaylistCover } from '../components/cards/CollectionCards'
import { TrackRow } from '../components/cards/TrackCard'
import { ConfirmModal } from '../components/modals/Modals'
import { Breadcrumbs, EmptyState, InfiniteSentinel, PageShell } from '../components/common/ui'
import { useInfiniteReveal } from '../hooks/useInfiniteScroll'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { exportPlaylist } from '../services/playlistIO'
import { fmtTotal } from '../utils/format'

export default function PlaylistPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const playlist = useLibrary((s) => s.playlists.find((p) => p.id === id))
  // Narrow action selectors: whole-store subscription re-rendered the
  // page (and defeated row memo) on any library change.
  const renamePlaylist = useLibrary((s) => s.renamePlaylist)
  const reorderPlaylist = useLibrary((s) => s.reorderPlaylist)
  const removeFromPlaylist = useLibrary((s) => s.removeFromPlaylist)
  const deletePlaylist = useLibrary((s) => s.deletePlaylist)
  const playQueue = usePlayer((s) => s.playQueue)
  const toast = useUi((s) => s.toast)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const dragFrom = useRef<number | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const reveal = useInfiniteReveal({
    total: playlist?.tracks.length ?? 0,
    pageSize: 30,
    resetKey: `playlist:${id}`,
  })

  const total = useMemo(
    () => playlist?.tracks.reduce((sum, t) => sum + (t.duration || 0), 0) ?? 0,
    [playlist],
  )
  if (!playlist) {
    return (
      <PageShell>
        <div className="px-5 pt-6 md:px-8">
          <EmptyState title="Playlist not found" hint="It may have been deleted." />
          <Link to="/library" className="btn-cobalt mt-5 inline-flex min-h-[48px] items-center rounded-full px-6 text-sm font-bold">
            Back to library
          </Link>
        </div>
      </PageShell>
    )
  }


  return (
    <PageShell>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Library', to: '/library' }, { label: playlist.name }]} />
      <div className="flex flex-col gap-5 px-5 pt-4 sm:flex-row sm:items-end sm:gap-6 md:px-8">
        <PlaylistCover
          tracks={playlist.tracks}
          iconSize={56}
          className="mx-auto w-40 max-w-full flex-none rounded-[24px] shadow-2xl shadow-black/60 sm:mx-0 sm:w-52 md:w-64"
        />
        <div className="min-w-0 flex-1">
          <p className="eyebrow">Playlist</p>
          {editing ? (
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault()
                if (!name.trim()) {
                  toast('Playlist name cannot be empty')
                  return
                }
                renamePlaylist(playlist.id, name, desc)
                setEditing(false)
                toast('Playlist updated')
              }}
            >
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                className="w-full max-w-md rounded-xl border border-line bg-panel px-4 py-3 text-lg font-semibold text-cream outline-none focus:border-cobalt-bright"
                aria-label="Playlist name"
              />
              <input
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="Description"
                maxLength={300}
                className="w-full max-w-md rounded-xl border border-line bg-panel px-4 py-3 text-[16px] text-cream outline-none focus:border-cobalt-bright"
                aria-label="Playlist description"
              />
              <div className="flex flex-wrap gap-3">
                <button type="submit" disabled={!name.trim()} className="btn-primary flex min-h-[48px] items-center gap-2 rounded-full px-6 text-sm font-bold disabled:opacity-50">
                  <Check size={16} /> Save
                </button>
                <button
                  type="button"
                  className="btn-glass flex min-h-[48px] items-center rounded-full px-6 text-sm font-bold text-cream transition hover:border-cobalt-bright"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <h1 className="mt-2 break-words font-display text-[34px] font-semibold sm:text-[42px] leading-[1.05] text-cream md:text-[60px]">
                {playlist.name}
              </h1>
              {playlist.description && (
                <p className="mt-3 max-w-lg text-[15px] text-fog">{playlist.description}</p>
              )}
              <p className="mt-2 text-[13px] text-fog">
                {playlist.tracks.length} {playlist.tracks.length === 1 ? 'song' : 'songs'}
                {total > 0 && ` · ${fmtTotal(total)}`}
              </p>
              <div className="mt-5 grid grid-cols-4 gap-2.5 sm:flex sm:flex-wrap sm:gap-3">
                <button
                  className="btn-primary col-span-2 flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:gap-2.5 sm:px-7 sm:text-sm disabled:opacity-50"
                  disabled={!playlist.tracks.length}
                  onClick={() => void playQueue(playlist.tracks)}
                >
                  <Play size={18} className="fill-current" /> Play
                </button>
                <button
                  className="btn-glass col-span-2 flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold text-cream transition hover:border-cobalt-bright disabled:opacity-50 sm:gap-2.5 sm:px-7 sm:text-sm"
                  disabled={!playlist.tracks.length}
                  onClick={() =>
                    void playQueue(
                      playlist.tracks,
                      Math.floor(Math.random() * playlist.tracks.length),
                      true,
                    )
                  }
                >
                  <Shuffle size={17} /> Shuffle
                </button>
                <button
                  className="btn-glass col-span-2 flex min-h-[50px] items-center justify-center gap-2 rounded-full px-3 text-[13px] font-bold sm:col-span-1 sm:gap-2.5 sm:px-6 sm:text-sm text-cream transition hover:border-cobalt-bright"
                  onClick={() => { exportPlaylist(playlist); toast('Playlist exported as JSON') }}
                >
                  <Download size={16} /> Export
                </button>
                <button
                  className="icon-btn h-[50px] w-full border border-line bg-panel sm:w-[50px]"
                  aria-label="Edit playlist" title="Edit playlist"
                  onClick={() => {
                    setName(playlist.name)
                    setDesc(playlist.description)
                    setEditing(true)
                  }}
                >
                  <Pencil size={18} />
                </button>
                <button
                  className="icon-btn h-[50px] w-full border border-line bg-panel sm:w-[50px]"
                  aria-label="Delete playlist" title="Delete playlist"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={18} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="mt-8 px-2 md:px-5">
        {playlist.tracks.length > 1 && (
          <p className="px-3 pb-2 text-[12px] text-fog">
            Drag songs to reorder, or use Move up / Move down in each song's ⋯ menu.
          </p>
        )}
        {!playlist.tracks.length ? (
          <EmptyState
            title="This playlist is empty"
            hint="Find a song, open its ⋯ menu and choose Add to playlist."
            actionLabel="Find songs"
            actionTo="/search"
          />
        ) : (
          playlist.tracks.slice(0, reveal.visibleCount).map((t, i) => (
            <div
              key={`${t.id}-${i}`}
              draggable
              onDragStart={(e) => {
                // Buttons/links inside the row (like, menu, artist) must
                // stay clickable — only drag from the row itself.
                if ((e.target as HTMLElement).closest('button, a')) { e.preventDefault(); return }
                dragFrom.current = i
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragFrom.current != null && dragFrom.current !== i) {
                  reorderPlaylist(playlist.id, dragFrom.current, i)
                }
                dragFrom.current = null
              }}
              className="cursor-grab active:cursor-grabbing"
              title="Drag to reorder"
            >
              <TrackRow
                track={t}
                queue={playlist.tracks}
                index={i}
                onRemove={() => {
                  removeFromPlaylist(playlist.id, t.id)
                  toast('Removed from playlist')
                }}
                onMoveUp={
                  i > 0
                    ? () => reorderPlaylist(playlist.id, i, i - 1)
                    : undefined
                }
                onMoveDown={
                  i < playlist.tracks.length - 1
                    ? () => reorderPlaylist(playlist.id, i, i + 1)
                    : undefined
                }
              />
            </div>
          ))
        )}
        {playlist.tracks.length > 30 && (
          <InfiniteSentinel
            sentinelRef={reveal.sentinelRef}
            exhausted={reveal.exhausted}
            total={playlist.tracks.length}
          />
        )}
      </div>
      <ConfirmModal
        open={confirmDelete}
        title="Delete playlist?"
        message={`“${playlist.name}” and its ${playlist.tracks.length} ${playlist.tracks.length === 1 ? 'song' : 'songs'} will be removed from your library. This cannot be undone.`}
        confirmLabel="Delete playlist"
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          deletePlaylist(playlist.id)
          toast('Playlist deleted')
          navigate('/library')
        }}
      />
    </PageShell>
  )
}
