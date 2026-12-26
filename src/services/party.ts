import { create } from 'zustand'
import type { Track } from '../types'
import { sanitizeTrack, uid } from '../utils/format'
import {
  cleanDisplayName, generatePartyCode, isValidPartyCode,
  normalizePartyCode as normalizeCode, toggleVoter, votersFromRemote, votersToMap,
} from '../utils/validate'
import { useAuth } from '../store/auth'
import { usePlayer } from '../store/player'
import { useUi } from '../store/ui'
import { loadFirebase } from './firebase'

/**
 * Party Mode — a shared live queue.
 *
 * Primary transport is Firebase Realtime Database (`parties/{code}`),
 * so friends on other phones can add songs and vote in real time.
 * That node needs the RTDB rules documented in README ("Party Mode");
 * until they are published Firebase answers PERMISSION_DENIED and the
 * party gracefully falls back to a same-browser live queue
 * (BroadcastChannel + localStorage, synced across tabs) with the UI
 * clearly labelling it "Local party" instead of pretending.
 *
 * The host's player is the source of truth for now-playing; guests can
 * listen along, and songs added mid-party flow straight into the
 * host's live queue.
 */

export interface PartyItem {
  id: string
  track: Track
  addedBy: string
  addedById: string
  addedAt: number
  voters: string[]
}

export interface PartyNowPlaying {
  track: Track | null
  playing: boolean
  progress: number
  updatedAt: number
}

interface PartyDoc {
  code: string
  hostId: string
  hostName: string
  createdAt: number
  expiresAt: number
  items: Record<string, PartyItem>
  nowPlaying: PartyNowPlaying
  ended?: boolean
}

export type PartySync = 'idle' | 'connecting' | 'live' | 'local'

interface PartyState {
  code: string | null
  role: 'host' | 'guest' | null
  sync: PartySync
  hostName: string
  items: PartyItem[]
  nowPlaying: PartyNowPlaying | null
  listenAlong: boolean
  queueLive: boolean
  error: string | null
  createParty: (hostName: string) => Promise<string | null>
  joinParty: (code: string, guestName: string) => Promise<boolean>
  leaveParty: () => void
  endParty: () => Promise<void>
  addTrack: (track: Track, name: string) => Promise<void>
  toggleVote: (itemId: string) => Promise<void>
  removeItem: (itemId: string) => Promise<void>
  playPartyQueue: () => Promise<void>
  setListenAlong: (v: boolean) => void
}

const PARTY_TTL = 12 * 60 * 60 * 1000
const MAX_ITEMS = 100

export const normalizePartyCode = normalizeCode

export const partyShareUrl = (code: string) =>
  `${window.location.origin}${window.location.pathname}#/party/${code}`

export const sortedPartyItems = (items: PartyItem[]) =>
  [...items].sort((a, b) => b.voters.length - a.voters.length || a.addedAt - b.addedAt)

function guestId(): string {
  try {
    let id = localStorage.getItem('vibeify-party-guest-id')
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = crypto.randomUUID?.().replace(/-/g, '') ?? uid() + uid()
      localStorage.setItem('vibeify-party-guest-id', id)
    }
    return id
  } catch {
    return uid() + uid()
  }
}
const ME = guestId()
export const PARTY_GUEST_ID = ME

/**
 * Identity for party ownership/votes. Signed-in listeners use their
 * Firebase uid — the only identity RTDB rules can verify, so live
 * host/guest/vote permissions key on it. Guests keep a local id and
 * their party stays local (rules require auth for live parties).
 */
const myId = () => useAuth.getState().user?.uid || ME
export const partyMyId = myId
const isSignedIn = () => !!useAuth.getState().user

const localKey = (code: string) => `vibeify-party-${code}`

function sanitizeDoc(raw: unknown, code: string): PartyDoc | null {
  if (!raw || typeof raw !== 'object') return null
  const d = raw as Partial<PartyDoc>
  if (typeof d.hostId !== 'string' || !d.hostId) return null
  const items: Record<string, PartyItem> = {}
  const rawItems = (d.items && typeof d.items === 'object' ? d.items : {}) as Record<string, unknown>
  for (const [id, value] of Object.entries(rawItems).slice(0, MAX_ITEMS)) {
    if (!value || typeof value !== 'object') continue
    const it = value as Partial<PartyItem>
    const track = sanitizeTrack(it.track)
    if (!track) continue
    items[id] = {
      id,
      track,
      addedBy: cleanDisplayName(it.addedBy, 'Guest').slice(0, 40),
      addedById: typeof it.addedById === 'string' ? it.addedById.slice(0, 128) : '',
      addedAt: Number.isFinite(it.addedAt) ? Number(it.addedAt) : Date.now(),
      voters: votersFromRemote(it.voters),
    }
  }
  const np = (d.nowPlaying || {}) as Partial<PartyNowPlaying>
  return {
    code,
    hostId: d.hostId.slice(0, 128),
    hostName: cleanDisplayName(d.hostName, 'Host').slice(0, 40),
    createdAt: Number.isFinite(d.createdAt) ? Number(d.createdAt) : Date.now(),
    expiresAt: Number.isFinite(d.expiresAt) ? Number(d.expiresAt) : Date.now() + PARTY_TTL,
    items,
    nowPlaying: {
      track: sanitizeTrack(np.track),
      playing: np.playing === true,
      progress: Number.isFinite(np.progress) ? Math.max(0, Number(np.progress)) : 0,
      updatedAt: Number.isFinite(np.updatedAt) ? Number(np.updatedAt) : 0,
    },
    ended: d.ended === true,
  }
}

let doc: PartyDoc | null = null
// Generation token: bumped on every teardown (leave / join another /
// create another / party ended). Async attach work captures its
// generation and must bail after each await if it changed, so a slow
// attach can never resurrect a party the user already left.
let partyGen = 0
let channel: BroadcastChannel | null = null
let unsubscribeRemote: (() => void) | null = null
let storageHandler: ((e: StorageEvent) => void) | null = null
let firebaseWrite: ((path: string, value: unknown) => Promise<void>) | null = null
let lastPublishedTrackId = ''
let lastPublishAt = 0
const syncedItemIds = new Set<string>()

function applyDoc(next: PartyDoc | null, fromRemote = false) {
  doc = next
  if (!next) {
    useParty.setState({ items: [], nowPlaying: null })
    return
  }
  const items = Object.values(next.items)
  useParty.setState({
    code: next.code,
    hostName: next.hostName,
    items,
    nowPlaying: next.nowPlaying,
    role: next.hostId === myId() ? 'host' : useParty.getState().role,
  })
  if (next.ended) {
    useUi.getState().toast('The host ended this party')
    teardown()
    useParty.setState({ code: null, role: null, sync: 'idle', items: [], nowPlaying: null, queueLive: false })
    return
  }
  const state = useParty.getState()
  // Host: songs guests add mid-party flow into the live player queue.
  if (fromRemote && state.role === 'host' && state.queueLive) {
    const player = usePlayer.getState()
    for (const item of sortedPartyItems(items)) {
      if (syncedItemIds.has(item.id)) continue
      syncedItemIds.add(item.id)
      if (player.current?.id === item.track.id) continue
      if (player.queue.some((t) => t.id === item.track.id)) continue
      player.addToQueue(item.track)
      useUi.getState().toast(`Party · ${item.addedBy} added a song`)
    }
  }
  // Guest listen-along: follow the host's track.
  if (state.role === 'guest' && state.listenAlong && next.nowPlaying.track) {
    const player = usePlayer.getState()
    const target = next.nowPlaying.track
    if (player.current?.id !== target.id) {
      const queue = sortedPartyItems(items).map((i) => i.track)
      void player.playTrack(target, queue.length ? queue : [target]).then(() => {
        const drift = next.nowPlaying.playing
          ? next.nowPlaying.progress + (Date.now() - next.nowPlaying.updatedAt) / 1000
          : next.nowPlaying.progress
        if (drift > 2) usePlayer.getState().seek(drift)
        if (!next.nowPlaying.playing && usePlayer.getState().playing) void usePlayer.getState().toggle()
      })
    } else if (next.nowPlaying.playing !== player.playing) {
      void player.toggle()
    }
  }
}

function persistLocal() {
  if (!doc) return
  try { localStorage.setItem(localKey(doc.code), JSON.stringify(doc)) } catch { /* full/blocked */ }
  try { channel?.postMessage({ from: ME, doc }) } catch { /* closed */ }
}

/** Remote (RTDB) shape: voters as {uid: true} map so rules can
 *  enforce one vote per signed-in listener. Local doc keeps a list. */
function toRemote(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  const v = value as Record<string, unknown>
  if (Array.isArray(v.voters)) return { ...v, voters: votersToMap(v.voters as string[]) }
  if (v.items && typeof v.items === 'object') {
    const items = Object.fromEntries(
      Object.entries(v.items as Record<string, PartyItem>).map(([id, item]) => [
        id,
        { ...item, voters: votersToMap(item.voters) },
      ]),
    )
    return { ...v, items }
  }
  return value
}

async function writeRemote(path: string, value: unknown) {
  if (!firebaseWrite || useParty.getState().sync !== 'live') return
  try {
    await firebaseWrite(path, toRemote(value))
  } catch {
    // Rules revoked / network dropped mid-party: keep the party alive
    // locally and say so, never lose the queue.
    useParty.setState({ sync: 'local', error: 'Live sync disconnected — this party is now local to this browser.' })
  }
}

async function mutate(next: PartyDoc, remotePath?: string, remoteValue?: unknown) {
  applyDoc(next)
  persistLocal()
  if (remotePath) await writeRemote(remotePath, remoteValue)
  else await writeRemote('', next)
}

function teardown() {
  partyGen += 1
  unsubscribeRemote?.()
  unsubscribeRemote = null
  channel?.close()
  channel = null
  if (storageHandler) window.removeEventListener('storage', storageHandler)
  storageHandler = null
  firebaseWrite = null
  doc = null
  syncedItemIds.clear()
  lastPublishedTrackId = ''
}

function attachLocal(code: string, gen: number) {
  try {
    channel = new BroadcastChannel(`vibeify-party-${code}`)
    channel.onmessage = (e: MessageEvent) => {
      if (gen !== partyGen) return // stale party
      const data = e.data as { from?: string; doc?: unknown }
      if (!data || data.from === ME) return
      const next = sanitizeDoc(data.doc, code)
      if (next) applyDoc(next, true)
    }
  } catch { channel = null }
  storageHandler = (e) => {
    if (gen !== partyGen) return // stale party
    if (e.key !== localKey(code) || !e.newValue) return
    try {
      const next = sanitizeDoc(JSON.parse(e.newValue), code)
      if (next) applyDoc(next, true)
    } catch { /* ignore */ }
  }
  window.addEventListener('storage', storageHandler)
}

/** Try Firebase; resolves 'live' | 'denied' | 'missing' | 'stale'. */
async function attachFirebase(
  code: string,
  initial: PartyDoc | null,
  gen: number,
): Promise<{ status: 'live' | 'denied' | 'missing' | 'stale'; doc: PartyDoc | null }> {
  const stale = () => gen !== partyGen
  try {
    const [{ db }, fb] = await Promise.all([loadFirebase(), import('firebase/database')])
    if (stale()) return { status: 'stale', doc: null }
    const base = `parties/${code}`
    const write = async (path: string, value: unknown) => {
      if (stale()) return // never write for a party already left
      await fb.set(fb.ref(db, path ? `${base}/${path}` : base), value)
    }
    if (initial) {
      await Promise.race([
        fb.set(fb.ref(db, base), toRemote(initial)),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000)),
      ])
      if (stale()) return { status: 'stale', doc: null }
    } else {
      const snap = await Promise.race([
        fb.get(fb.ref(db, base)),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000)),
      ])
      if (stale()) return { status: 'stale', doc: null }
      const remote = sanitizeDoc((snap as { val: () => unknown }).val(), code)
      if (!remote) return { status: 'missing', doc: null }
      applyDoc(remote, true)
      if (stale()) return { status: 'stale', doc: null }
    }
    firebaseWrite = write
    unsubscribeRemote = fb.onValue(
      fb.ref(db, base),
      (snap) => {
        if (stale()) return
        const remote = sanitizeDoc(snap.val(), code)
        if (remote) {
          applyDoc(remote, true)
          try { localStorage.setItem(localKey(code), JSON.stringify(remote)) } catch { /* ignore */ }
        }
      },
      () => {
        if (!stale() && useParty.getState().sync === 'live') {
          useParty.setState({ sync: 'local', error: 'Live sync disconnected — this party is now local to this browser.' })
        }
      },
    )
    if (stale()) {
      unsubscribeRemote?.()
      unsubscribeRemote = null
      if (firebaseWrite === write) firebaseWrite = null
      return { status: 'stale', doc: null }
    }
    return { status: 'live', doc }
  } catch {
    if (stale()) return { status: 'stale', doc: null }
    firebaseWrite = null
    return { status: 'denied', doc: null }
  }
}

export const useParty = create<PartyState>((set, get) => ({
  code: null,
  role: null,
  sync: 'idle',
  hostName: '',
  items: [],
  nowPlaying: null,
  listenAlong: false,
  queueLive: false,
  error: null,

  createParty: async (hostName) => {
    teardown()
    const gen = partyGen
    const code = generatePartyCode()
    const player = usePlayer.getState()
    const seed = player.current
      ? [player.current, ...player.queue.slice(player.index + 1)]
      : player.queue
    const items: Record<string, PartyItem> = {}
    seed.slice(0, 30).forEach((track, i) => {
      const id = uid()
      items[id] = {
        id, track, addedBy: cleanDisplayName(hostName, 'Host').slice(0, 40),
        addedById: myId(),
        addedAt: Date.now() + i, voters: [],
      }
      syncedItemIds.add(id)
    })
    const initial: PartyDoc = {
      code,
      hostId: myId(),
      hostName: cleanDisplayName(hostName, 'Host').slice(0, 40),
      createdAt: Date.now(),
      expiresAt: Date.now() + PARTY_TTL,
      items,
      nowPlaying: {
        track: player.current,
        playing: player.playing,
        progress: player.progress,
        updatedAt: Date.now(),
      },
    }
    set({ code, role: 'host', sync: 'connecting', error: null, listenAlong: false, queueLive: false })
    attachLocal(code, gen)
    applyDoc(initial)
    persistLocal()
    const result = await attachFirebase(code, initial, gen)
    if (gen !== partyGen || result.status === 'stale') return null // left/joined another meanwhile
    set({
      sync: result.status === 'live' ? 'live' : 'local',
      error: result.status === 'live'
        ? null
        : isSignedIn()
          ? 'Live cross-device sync is not enabled yet — this party works across tabs on this browser. Publish the Party Mode database rules to invite friends on other phones.'
          : 'You are not signed in, so this party works across tabs on this browser only. Sign in to host a live party friends can join from other phones.',
    })
    useUi.getState().toast(`Party ${code} is ready — share the link`)
    return code
  },

  joinParty: async (rawCode, guestName) => {
    const code = normalizePartyCode(rawCode)
    if (!isValidPartyCode(code)) {
      set({ error: 'Enter the 8-character party code.' })
      return false
    }
    if (get().code === code && get().sync !== 'idle') return true
    teardown()
    const gen = partyGen
    set({ code, role: 'guest', sync: 'connecting', error: null, listenAlong: false, queueLive: false })
    attachLocal(code, gen)
    let local: PartyDoc | null = null
    try {
      const raw = localStorage.getItem(localKey(code))
      if (raw) local = sanitizeDoc(JSON.parse(raw), code)
    } catch { local = null }
    if (local && local.expiresAt > Date.now() && !local.ended) applyDoc(local)
    const result = await attachFirebase(code, null, gen)
    if (gen !== partyGen || result.status === 'stale') return false // left/joined another meanwhile
    if (result.status === 'live') {
      if (doc && doc.expiresAt < Date.now()) {
        teardown()
        set({ code: null, role: null, sync: 'idle', error: 'This party has expired. Ask the host for a new link.' })
        return false
      }
      set({ sync: 'live', error: null, role: doc?.hostId === myId() ? 'host' : 'guest' })
      useUi.getState().toast(`Joined party ${code}`)
      return true
    }
    if (local && local.expiresAt > Date.now() && !local.ended) {
      set({ sync: 'local', role: local.hostId === myId() ? 'host' : 'guest', error: null })
      useUi.getState().toast(`Joined party ${code} on this browser`)
      return true
    }
    teardown()
    set({
      code: null, role: null, sync: 'idle',
      error: result.status === 'missing'
        ? 'Party not found. Check the code or ask the host for a fresh link.'
        : isSignedIn()
          ? 'Live party sync is not enabled yet, so this party cannot be joined from another device. The host can publish the Party Mode database rules to open it up.'
          : 'Sign in to join a live party from this device, or ask the host for a fresh link.',
    })
    void guestName
    return false
  },

  leaveParty: () => {
    teardown()
    set({ code: null, role: null, sync: 'idle', items: [], nowPlaying: null, listenAlong: false, queueLive: false, error: null })
  },

  endParty: async () => {
    // Host only — enforced here and by RTDB rules (ended write).
    if (!doc || get().role !== 'host' || doc.hostId !== myId()) return
    const gen = partyGen
    const ended = { ...doc, ended: true }
    await mutate(ended, 'ended', true)
    if (gen !== partyGen) return // user already moved to another party
    try { localStorage.removeItem(localKey(ended.code)) } catch { /* ignore */ }
    teardown()
    set({ code: null, role: null, sync: 'idle', items: [], nowPlaying: null, listenAlong: false, queueLive: false, error: null })
    useUi.getState().toast('Party ended')
  },

  addTrack: async (track, name) => {
    if (!doc) return
    const clean = sanitizeTrack(track)
    if (!clean) return
    const existing = Object.values(doc.items).find((i) => i.track.id === clean.id)
    if (existing) {
      await get().toggleVote(existing.id)
      useUi.getState().toast('Already in the party queue — voted for it')
      return
    }
    if (Object.keys(doc.items).length >= MAX_ITEMS) {
      useUi.getState().toast('Party queue is full')
      return
    }
    const item: PartyItem = {
      id: uid(),
      track: clean,
      addedBy: cleanDisplayName(name, 'Guest').slice(0, 40),
      addedById: myId(),
      addedAt: Date.now(),
      voters: [myId()],
    }
    syncedItemIds.add(item.id)
    const next = { ...doc, items: { ...doc.items, [item.id]: item } }
    await mutate(next, `items/${item.id}`, item)
    // Host playing live: our own addition joins the player queue too.
    if (get().role === 'host' && get().queueLive) {
      const player = usePlayer.getState()
      if (player.current?.id !== clean.id && !player.queue.some((t) => t.id === clean.id)) {
        player.addToQueue(clean)
      }
    }
    useUi.getState().toast('Added to the party queue')
  },

  toggleVote: async (itemId) => {
    if (!doc?.items[itemId]) return
    const item = doc.items[itemId]
    const me = myId()
    const voters = toggleVoter(item.voters, me)
    const nextItem = { ...item, voters }
    // Remote write touches ONLY our own voter node
    // (items/{id}/voters/{uid}) — rules reject voting for anyone
    // else or rewriting the item/track through a vote.
    await mutate(
      { ...doc, items: { ...doc.items, [itemId]: nextItem } },
      `items/${itemId}/voters/${me}`,
      voters.includes(me) ? true : null,
    )
  },

  removeItem: async (itemId) => {
    if (!doc?.items[itemId]) return
    const item = doc.items[itemId]
    if (get().role !== 'host' && item.addedById !== myId()) return
    const items = { ...doc.items }
    delete items[itemId]
    await mutate({ ...doc, items }, `items/${itemId}`, null)
    useUi.getState().toast('Removed from the party queue')
  },

  playPartyQueue: async () => {
    const tracks = sortedPartyItems(get().items).map((i) => i.track)
    if (!tracks.length) {
      useUi.getState().toast('Add a song to the party queue first')
      return
    }
    get().items.forEach((i) => syncedItemIds.add(i.id))
    set({ queueLive: true })
    await usePlayer.getState().playQueue(tracks)
    usePlayer.setState({ sessionLabel: `Party ${get().code || ''}`.trim() })
    useUi.getState().toast('Party queue is live — new songs will join automatically')
  },

  setListenAlong: (v) => {
    set({ listenAlong: v })
    if (v && doc) applyDoc(doc, true)
    useUi.getState().toast(v ? 'Listening along with the host' : 'Listen-along off')
  },
}))

// Host publishes now-playing so guests can follow in real time.
usePlayer.subscribe((s, prev) => {
  const party = useParty.getState()
  if (!doc || party.role !== 'host' || doc.hostId !== myId() || party.sync === 'idle') return
  const trackChanged = s.current?.id !== prev.current?.id
  const playChanged = s.playing !== prev.playing
  const now = Date.now()
  if (!trackChanged && !playChanged && now - lastPublishAt < 5000) return
  if (!s.playing && !playChanged && !trackChanged) return
  lastPublishAt = now
  lastPublishedTrackId = s.current?.id || ''
  void lastPublishedTrackId
  const nowPlaying: PartyNowPlaying = {
    track: s.current,
    playing: s.playing,
    progress: s.progress,
    updatedAt: now,
  }
  const next = { ...doc, nowPlaying }
  applyDoc(next)
  persistLocal()
  void writeRemote('nowPlaying', nowPlaying)
})
