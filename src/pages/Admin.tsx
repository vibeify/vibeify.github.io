import {
  Activity, CalendarClock, Download, Lock, Megaphone, Music2, Play, Power, Search,
  ShieldCheck, Trophy, UserPlus, Users,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { PageShell, Section } from '../components/common/ui'
import { loadFirebase } from '../services/firebase'
import {
  ADMIN_EMAIL, dayKey, isAdminEmail, isAdminUser,
  type PresenceEntry, type UserProfile,
} from '../services/admin'
import { useAuth } from '../store/auth'
import { useSiteConfig, type SiteConfig } from '../store/siteConfig'
import { useUi } from '../store/ui'

interface TopSong { id: string; title: string; artist: string; artwork: string; count: number }

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback)
const num = (v: unknown) => (Number.isFinite(v) && (v as number) > 0 ? (v as number) : 0)

const fmtDate = (ts?: number) =>
  ts && Number.isFinite(ts)
    ? new Date(ts).toLocaleString('en-IN', {
        day: 'numeric', month: 'short', year: 'numeric',
        hour: 'numeric', minute: '2-digit',
      })
    : '—'

const ago = (ts?: number) => {
  if (!ts || !Number.isFinite(ts)) return '—'
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

function StatCard({
  icon: Icon, label, value, sub,
}: {
  icon: typeof Users; label: string; value: string | number; sub?: string
}) {
  return (
    <div className="rounded-3xl border border-line bg-[linear-gradient(150deg,#26355c,#20211f_75%)] p-4 sm:p-5">
      <Icon size={20} className="text-cobalt-bright" />
      <p className="mt-3 font-display text-[30px] font-semibold leading-none text-cream sm:text-[36px]">
        {value}
      </p>
      <p className="mt-1.5 text-[12px] font-semibold uppercase tracking-[0.18em] text-fog">
        {label}
      </p>
      {sub && <p className="mt-1 text-[12px] text-fog">{sub}</p>}
    </div>
  )
}

function Toggle({
  icon: Icon, title, desc, on, danger, busy, onChange,
}: {
  icon: typeof Power; title: string; desc: string; on: boolean
  danger?: boolean; busy?: boolean; onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-3.5">
      <span
        className={`grid h-10 w-10 flex-none place-items-center rounded-full ${
          danger && !on
            ? 'bg-red-500/[0.16] text-red-300 ring-1 ring-red-400/40'
            : 'bg-cobalt/[0.18] text-cobalt-bright ring-1 ring-cobalt/40'
        }`}
      >
        <Icon size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-cream">{title}</span>
        <span className="block text-[12px] leading-relaxed text-fog">{desc}</span>
      </span>
      <span className={`flex-none text-[11px] font-bold uppercase tracking-wider ${on ? 'text-emerald-300' : 'text-fog'}`}>
        {on ? 'ON' : 'OFF'}
      </span>
      <button
        role="switch"
        aria-checked={on}
        aria-label={title}
        disabled={busy}
        onClick={() => onChange(!on)}
        className={`relative h-8 w-[52px] flex-none rounded-full transition disabled:opacity-50 ${
          on ? 'bg-cobalt' : 'bg-white/[0.12]'
        }`}
      >
        <span
          className={`absolute top-1 h-6 w-6 rounded-full bg-cream transition-all ${
            on ? 'left-[24px]' : 'left-1'
          }`}
        />
      </button>
    </div>
  )
}

/** Killer switch + feature toggles (RTDB config; admin-only page). */
function SiteControls() {
  const siteEnabled = useSiteConfig((s) => s.siteEnabled)
  const downloadForAll = useSiteConfig((s) => s.downloadForAll)
  const adsEnabled = useSiteConfig((s) => s.adsEnabled)
  const dailyOneAd = useSiteConfig((s) => s.dailyOneAd)
  const adBreakEverySongs = useSiteConfig((s) => s.adBreakEverySongs)
  const adSkipAfterSec = useSiteConfig((s) => s.adSkipAfterSec)
  const adsensePublisherId = useSiteConfig((s) => s.adsensePublisherId)
  const adsenseSlotId = useSiteConfig((s) => s.adsenseSlotId)
  const update = useSiteConfig((s) => s.update)
  const toast = useUi((s) => s.toast)
  const [busy, setBusy] = useState(false)
  const [pub, setPub] = useState<string | null>(null)
  const [slot, setSlot] = useState<string | null>(null)

  const apply = async (patch: Partial<SiteConfig>, label: string) => {
    setBusy(true)
    const ok = await update(patch)
    setBusy(false)
    toast(
      ok
        ? label
        : 'Save nahi hua — Firebase rules mein config node add karke Publish karo, phir try karo.',
    )
    return ok
  }

  const flipSite = (on: boolean) => {
    if (
      !on &&
      !window.confirm(
        'Website BAND kar dein? Sab listeners ko maintenance screen dikhega — sirf aap (admin) website khol paoge.',
      )
    )
      return
    void apply(
      { siteEnabled: on },
      on ? 'Website ON ho gayi — sabke liye khul gayi.' : 'Website BAND — maintenance screen sabko dikh raha hai.',
    )
  }

  const saveAdSense = async () => {
    const ok = await apply(
      {
        adsensePublisherId: (pub ?? adsensePublisherId).trim(),
        adsenseSlotId: (slot ?? adsenseSlotId).trim(),
      },
      'AdSense ids save ho gaye.',
    )
    if (ok) {
      setPub(null)
      setSlot(null)
    }
  }

  const inputCls =
    'min-h-[44px] w-full min-w-0 rounded-full border border-line bg-ink px-4 text-[16px] text-cream outline-none placeholder:text-fog sm:text-[14px]'

  return (
    <div className="divide-y divide-line rounded-3xl border border-line bg-panel">
      <Toggle
        icon={Power}
        title="Website (Killer Switch)"
        desc="OFF karte hi poori website band — sabko maintenance screen, sirf admin ko khulegi."
        on={siteEnabled}
        danger
        busy={busy}
        onChange={flipSite}
      />
      <Toggle
        icon={Download}
        title="Download sabke liye"
        desc="ON = har listener gaana download kar sakega. OFF = sirf admin (abhi jaisa)."
        on={downloadForAll}
        busy={busy}
        onChange={(v) =>
          void apply(
            { downloadForAll: v },
            v ? 'Download sabke liye ON.' : 'Download sirf admin ke liye.',
          )
        }
      />
      <Toggle
        icon={Megaphone}
        title="Advertisement"
        desc="ON = home aur player mein ad slot dikhega. AdSense ids neeche bharo, warna VIBEIFY ka apna placeholder ad chalega."
        on={adsEnabled}
        busy={busy}
        onChange={(v) =>
          void apply(
            { adsEnabled: v },
            v ? 'Advertisement ON.' : 'Advertisement band.',
          )
        }
      />
      <Toggle
        icon={CalendarClock}
        title="Daily One Ad (din mein ek ad)"
        desc="Advertisement ON ke saath: user ko din mein pehli baar website kholne par sirf ek ad dikhega, uske baad poora din ad-free chalega. OFF = normal ad slots baar-baar dikhenge."
        on={dailyOneAd}
        busy={busy}
        onChange={(v) =>
          void apply(
            { dailyOneAd: v },
            v
              ? 'Daily One Ad ON — din mein ek ad, phir ad-free.'
              : 'Daily One Ad OFF — normal ad slots chalenge.',
          )
        }
      />
      <div className="space-y-3 px-4 py-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-fog">
          Ad break (Spotify style)
        </p>
        <label className="flex items-center justify-between gap-3 text-[13px] text-cream">
          Har kitne gaano ke baad ad break
          <select
            value={adBreakEverySongs}
            disabled={busy}
            onChange={(e) => void apply({ adBreakEverySongs: Number(e.target.value) }, 'Ad break frequency save ho gayi.')}
            className="min-h-[44px] rounded-full border border-line bg-ink px-3 text-[14px] text-cream outline-none"
            aria-label="Ad break every N songs"
          >
            <option value={0}>Band (off)</option>
            {[2, 3, 4, 5, 6, 8, 10].map((n) => (
              <option key={n} value={n}>Har {n} gaane</option>
            ))}
          </select>
        </label>
        <label className="flex items-center justify-between gap-3 text-[13px] text-cream">
          Skip button kitne second baad
          <select
            value={adSkipAfterSec}
            disabled={busy}
            onChange={(e) => void apply({ adSkipAfterSec: Number(e.target.value) }, 'Skip timing save ho gayi.')}
            className="min-h-[44px] rounded-full border border-line bg-ink px-3 text-[14px] text-cream outline-none"
            aria-label="Skip ad after seconds"
          >
            {[0, 3, 5, 8, 10].map((n) => (
              <option key={n} value={n}>{n === 0 ? 'Turant' : `${n} second`}</option>
            ))}
          </select>
        </label>
        <p className="text-[12px] leading-relaxed text-fog">
          Advertisement ON hone par gaano ke beech full-screen ad break aayega
          (15 second, skip upar wali timing ke baad). Daily One Ad ON ho to
          break nahi aayega — din mein sirf ek ad. Admin ko kabhi ad nahi dikhta.
        </p>
      </div>
      <div className="space-y-2.5 px-4 py-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-fog">
          Google AdSense (optional)
        </p>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <input
            value={pub ?? adsensePublisherId}
            onChange={(e) => setPub(e.target.value)}
            maxLength={32}
            placeholder="Publisher ID · ca-pub-…"
            aria-label="AdSense publisher ID"
            className={inputCls}
          />
          <input
            value={slot ?? adsenseSlotId}
            onChange={(e) => setSlot(e.target.value)}
            maxLength={20}
            inputMode="numeric"
            placeholder="Ad slot ID"
            aria-label="AdSense ad slot ID"
            className={inputCls}
          />
          <button
            onClick={() => void saveAdSense()}
            disabled={busy || (pub === null && slot === null)}
            className="btn-glass flex min-h-[44px] flex-none items-center justify-center rounded-full px-5 text-[13px] font-semibold text-cream disabled:opacity-50"
          >
            Save
          </button>
        </div>
        <p className="text-[12px] leading-relaxed text-fog">
          Dono ids bharne par asli AdSense ad chalega; khaali rakho to
          placeholder ad dikhega. AdSense account banana aur site approve
          karwana Google par hota hai — yahan sirf ids lagti hain.
        </p>
      </div>
    </div>
  )
}

export default function Admin() {
  const user = useAuth((s) => s.user)
  const loading = useAuth((s) => s.loading)
  const isAdmin = isAdminUser(user)

  const [presence, setPresence] = useState<PresenceEntry[]>([])
  const [users, setUsers] = useState<UserProfile[]>([])
  const [totalPlays, setTotalPlays] = useState(0)
  const [todayPlays, setTodayPlays] = useState(0)
  const [topSongs, setTopSongs] = useState<TopSong[]>([])
  const [error, setError] = useState('')
  const [dataLoading, setDataLoading] = useState(true)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!isAdmin) return
    let offs: Array<() => void> = []
    let cancelled = false
    void (async () => {
      try {
        const [{ db }, { ref, onValue }] = await Promise.all([
          loadFirebase(),
          import('firebase/database'),
        ])
        if (cancelled) return
        const onErr = () => {
          setDataLoading(false)
          setError('permission')
        }
        offs = [
          onValue(ref(db, 'presence'), (snap) => {
            setDataLoading(false)
            const v = (snap.val() ?? {}) as Record<string, PresenceEntry>
            const now = Date.now()
            setPresence(
              Object.values(v)
                .filter((p) => p && typeof p === 'object' && now - num(p.lastSeen) < 180_000 && num(p.lastSeen) > 0)
                .map((p) => ({
                  name: str(p.name, 'Guest') || 'Guest',
                  guest: p.guest === true || (p as PresenceEntry).uid === 'guest',
                  page: str(p.page, '/'),
                  startedAt: num(p.startedAt),
                  lastSeen: num(p.lastSeen),
                  device: str(p.device) || str(p.ua, 'Web'),
                  uid: str(p.uid) || undefined,
                  email: str(p.email) || undefined,
                  ua: str(p.ua) || undefined,
                }))
                .sort((a, b) => b.lastSeen - a.lastSeen),
            )
          }, onErr),
          onValue(ref(db, 'users'), (snap) => {
            setDataLoading(false)
            const v = (snap.val() ?? {}) as Record<
              string,
              { profile?: Partial<UserProfile> }
            >
            setUsers(
              Object.entries(v)
                .filter(([, u]) => typeof u?.profile?.email === 'string' && u.profile.email)
                .map(([uid, u]) => ({
                  uid,
                  name: str(u.profile!.name, 'Listener') || 'Listener',
                  email: u.profile!.email as string,
                  photoURL:
                    typeof u.profile!.photoURL === 'string' &&
                    /^https:\/\//i.test(u.profile!.photoURL)
                      ? u.profile!.photoURL
                      : null,
                  provider: str(u.profile!.provider, 'email') || 'email',
                  createdAt: num(u.profile!.createdAt),
                  lastSeen: num(u.profile!.lastSeen),
                  loginCount: num(u.profile!.loginCount) || 1,
                }))
                .sort((a, b) => b.createdAt - a.createdAt),
            )
          }, onErr),
          onValue(ref(db, 'stats/plays'), (snap) =>
            setTotalPlays(num(snap.val())),
          onErr),
          onValue(ref(db, `stats/days/${dayKey()}`), (snap) => {
            const v = snap.val() as {
              plays?: number
              songs?: Record<string, Partial<TopSong>>
            } | null
            setTodayPlays(num(v?.plays))
            setTopSongs(
              Object.entries(v?.songs ?? {})
                .filter(([, s]) => s && typeof s === 'object')
                .map(([id, s]) => ({
                  id,
                  title: str(s.title, 'Unknown') || 'Unknown',
                  artist: str(s.artist),
                  artwork: /^https:\/\//i.test(str(s.artwork)) ? str(s.artwork) : '',
                  count: num(s.count),
                }))
                .sort((a, b) => b.count - a.count)
                .slice(0, 10),
            )
          }, onErr),
        ]
      } catch {
        if (!cancelled)
          setError('Could not connect to Firebase. Check your connection.')
      }
    })()
    return () => {
      cancelled = true
      offs.forEach((off) => off())
    }
  }, [isAdmin])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
    )
  }, [users, query])

  const exportCsv = () => {
    if (!isAdmin) return // admin-only, re-checked at export time
    const rows = [
      ['Name', 'Email', 'Provider', 'Joined', 'Last seen', 'Logins'],
      ...filtered.map((u) => [
        u.name, u.email, u.provider, fmtDate(u.createdAt),
        fmtDate(u.lastSeen), String(u.loginCount),
      ]),
    ]
    // Neutralise spreadsheet formula injection (=, +, -, @, tab/CR prefixes).
    const cell = (c: string) =>
      `"${(/^[=+\-@\t\r]/.test(c) ? `'${c}` : c).replace(/"/g, '""')}"`
    const csv = rows.map((r) => r.map(cell).join(',')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = 'vibeify-users.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }

  if (loading) {
    return (
      <PageShell>
        <div className="space-y-4 px-5 pt-6 md:px-8">
          <div className="skeleton h-10 w-64 rounded" />
          <div className="skeleton h-40 rounded-3xl" />
        </div>
      </PageShell>
    )
  }

  if (!isAdmin) {
    return (
      <PageShell>
        <div className="mx-auto max-w-md px-5 pt-20 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-cobalt/[0.18] text-cobalt-bright ring-1 ring-cobalt/40">
            <Lock size={26} />
          </span>
          <h1 className="mt-6 font-display text-[30px] font-semibold text-cream">
            Access denied
          </h1>
          <p className="mt-2 text-[14px] leading-relaxed text-fog">
            This is the VIBEIFY admin section. Only the admin account can
            open it.
            {user
              ? ' You are signed in with a different account.'
              : ' Please log in with the admin Google account.'}
          </p>
        </div>
      </PageShell>
    )
  }

  const guests = presence.filter((p) => p.guest ?? p.uid === 'guest').length

  return (
    <PageShell>
      <div className="px-5 pt-6 md:px-8">
        <p className="eyebrow flex items-center gap-1.5">
          <ShieldCheck size={13} className="text-cobalt-bright" /> Admin · {ADMIN_EMAIL}
        </p>
        <h1 className="mt-2 font-display text-[34px] font-semibold leading-tight text-cream sm:text-[42px]">
          Dashboard
        </h1>
        <p className="mt-1 text-[14px] text-fog">
          Live activity, registered users and plays on VIBEIFY.
        </p>
        {error && (
          <div className="mt-5 rounded-2xl border border-cobalt/40 bg-cobalt/[0.12] p-4 text-[13px] leading-relaxed text-cream">
            <p className="font-semibold">
              Data nahi dikh raha — Firebase setup adhoora hai / Data blocked
              by Firebase rules.
            </p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-fog">
              <li>
                Firebase console → Realtime Database → Rules mein admin
                rules paste karke <b className="text-cream">Publish</b> karo
                (rules Muse se maang lo — README mein jaan-boojh kar nahi
                rakhe).
              </li>
              <li>
                Authentication → Sign-in method → <b className="text-cream">Google</b> aur{' '}
                <b className="text-cream">Email/Password</b> enable karo.
              </li>
              <li>
                Authentication → Settings → Authorized domains mein{' '}
                <b className="text-cream">vibeify.github.io</b> add karo.
              </li>
              <li>Phir is page ko refresh karo — data live dikhega.</li>
            </ol>
          </div>
        )}
        {dataLoading && !error && (
          <div className="mt-5 space-y-3" aria-label="Loading admin data">
            <div className="skeleton h-24 rounded-3xl" />
            <div className="skeleton h-40 rounded-3xl" />
            <p className="text-[13px] text-fog">Data load ho raha hai…</p>
          </div>
        )}
      </div>

      <Section eyebrow="Control" title="Website controls">
        <div className="px-5 md:px-8">
          <SiteControls />
        </div>
      </Section>

      <Section eyebrow="Live" title="Overview">
        <div className="grid grid-cols-2 gap-3 px-5 sm:gap-4 md:px-8 lg:grid-cols-4">
          <StatCard icon={Activity} label="Active now" value={presence.length}
            sub={`${presence.length - guests} logged in · ${guests} guests`} />
          <StatCard icon={Users} label="Registered users" value={users.length} />
          <StatCard icon={Play} label="Total plays" value={totalPlays} />
          <StatCard icon={Music2} label="Plays today" value={todayPlays} />
        </div>
      </Section>

      <Section eyebrow="Live" title="Active users">
        <div className="px-5 md:px-8">
          {presence.length === 0 ? (
            <p className="text-[14px] text-fog">Abhi koi active nahi hai — jaise hi koi website kholega, wo yahan live dikhega. (No one active right now.)</p>
          ) : (
            <ul className="divide-y divide-line rounded-3xl border border-line bg-panel">
              {presence.map((p, i) => (
                <li key={i} className="flex items-center gap-3 px-4 py-3">
                  <span className="relative grid h-10 w-10 flex-none place-items-center rounded-full bg-cobalt font-display text-[14px] font-bold text-cream">
                    {(p.name || 'G').charAt(0).toUpperCase()}
                    <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-panel" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-cream">
                      {p.name || 'Guest'}
                      {(p.guest ?? p.uid === 'guest') && (
                        <span className="ml-2 text-[12px] font-normal text-fog">guest</span>
                      )}
                    </span>
                    <span className="block truncate text-[12px] text-fog">
                      {p.page} · {p.device ?? p.ua ?? 'Web'}
                    </span>
                  </span>
                  <span className="flex-none whitespace-nowrap text-right text-[11px] text-fog sm:text-[12px]">
                    since {ago(p.startedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      <Section eyebrow="Today" title="Top songs today">
        <div className="px-5 md:px-8">
          {topSongs.length === 0 ? (
            <p className="text-[14px] text-fog">Aaj abhi koi gaana nahi baja — play hote hi top songs yahan aayenge. (No plays today yet.)</p>
          ) : (
            <ol className="divide-y divide-line rounded-3xl border border-line bg-panel">
              {topSongs.map((s, i) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-6 flex-none text-center font-display text-[15px] font-bold text-cobalt-bright">
                    {i + 1}
                  </span>
                  {s.artwork && (
                    <img src={s.artwork} alt="" className="h-11 w-11 flex-none rounded-xl object-cover" loading="lazy" decoding="async" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-cream">{s.title}</span>
                    <span className="block truncate text-[12px] text-fog">{s.artist}</span>
                  </span>
                  <span className="flex flex-none items-center gap-1 text-[13px] font-semibold text-cream">
                    <Trophy size={14} className="text-cobalt-bright" /> {s.count}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </Section>

      <Section eyebrow="Accounts" title="Registered users">
        <div className="px-5 md:px-8">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <label className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-panel px-4 py-2">
              <Search size={16} className="flex-none text-fog" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                maxLength={120}
                placeholder="Search name or email…"
                className="w-full bg-transparent text-[16px] text-cream outline-none placeholder:text-fog sm:text-[14px]"
              />
            </label>
            <button onClick={exportCsv} className="btn-glass flex min-h-[44px] flex-none items-center gap-2 rounded-full px-4 text-[13px] font-semibold text-cream">
              <Download size={15} /> Export CSV
            </button>
          </div>

          {users.length > 0 && (
            <p className="mb-3 flex flex-wrap items-center gap-1.5 break-all text-[13px] text-fog">
              <UserPlus size={14} className="text-cobalt-bright" />
              Latest registration: {users[0].name} ({users[0].email}) · {ago(users[0].createdAt)}
            </p>
          )}

          {filtered.length === 0 ? (
            <p className="text-[14px] text-fog">
              {users.length === 0
                ? 'Abhi koi registered user nahi — jaise hi koi login karega, wo yahan dikhega. (No registered users yet.)'
                : 'No users match your search.'}
            </p>
          ) : (
            <>
            <ul className="divide-y divide-line rounded-3xl border border-line bg-panel sm:hidden">
              {filtered.map((u) => (
                <li key={u.uid} className="flex items-center gap-3 px-4 py-3">
                  {u.photoURL ? (
                    <img src={u.photoURL} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                      className="h-10 w-10 flex-none rounded-full object-cover" />
                  ) : (
                    <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-cobalt font-display text-[14px] font-bold text-cream">
                      {u.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-cream">
                      {u.name}
                      {isAdminEmail(u.email) && (
                        <span className="ml-2 rounded-full bg-cobalt px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cream">Admin</span>
                      )}
                    </span>
                    <span className="block truncate text-[12px] text-fog">{u.email}</span>
                    <span className="block text-[12px] capitalize text-fog">
                      {u.provider} · joined {fmtDate(u.createdAt)} · {u.loginCount} logins
                    </span>
                  </span>
                  <span className="flex-none whitespace-nowrap text-right text-[11px] text-fog">{ago(u.lastSeen)}</span>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto overscroll-x-contain rounded-3xl border border-line bg-panel sm:block">
              <table className="w-full min-w-[640px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[11px] uppercase tracking-[0.16em] text-fog">
                    <th className="px-4 py-3 font-semibold">User</th>
                    <th className="px-4 py-3 font-semibold">Provider</th>
                    <th className="px-4 py-3 font-semibold">Joined</th>
                    <th className="px-4 py-3 font-semibold">Last seen</th>
                    <th className="px-4 py-3 font-semibold">Logins</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filtered.map((u) => (
                    <tr key={u.uid}>
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-3">
                          {u.photoURL ? (
                            <img src={u.photoURL} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                              className="h-9 w-9 flex-none rounded-full object-cover" />
                          ) : (
                            <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-cobalt font-display text-[13px] font-bold text-cream">
                              {u.name.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span className="min-w-0">
                            <span className="block truncate font-semibold text-cream">
                              {u.name}
                              {isAdminEmail(u.email) && (
                                <span className="ml-2 rounded-full bg-cobalt px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cream">
                                  Admin
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-fog">{u.email}</span>
                          </span>
                        </span>
                      </td>
                      <td className="px-4 py-3 capitalize text-fog">{u.provider}</td>
                      <td className="px-4 py-3 text-fog">{fmtDate(u.createdAt)}</td>
                      <td className="px-4 py-3 text-fog">{ago(u.lastSeen)}</td>
                      <td className="px-4 py-3 text-cream">{u.loginCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      </Section>
    </PageShell>
  )
}
