# VIBEIFY

**FEEL THE MUSIC.** — *Music has a new feeling.*

A premium, full-featured music streaming platform: real search and playback
(up to 320 kbps) through a JioSaavn-compatible API, an editorial
cobalt-on-ink design, a persistent global player, playlists, liked songs,
library, mood discovery and a full-screen listening experience.

## Live

Deployed with GitHub Pages + GitHub Actions:
`https://vibeify.github.io/`

Repository: `https://github.com/vibeify/vibeify.github.io`

Every push to `main` triggers `.github/workflows/deploy.yml`
(checkout → setup-node → `npm ci` → build → upload-pages-artifact →
deploy-pages).

## Stack

- React + Vite + TypeScript
- Tailwind CSS v4
- React Router (HashRouter — GitHub Pages safe)
- Zustand (player, library, UI state; persisted to localStorage)
- Lucide icons, Framer Motion
- HTML5 Audio API (single global audio engine)
- Firebase Auth + Realtime Database (optional accounts, library sync)

## API

Base: `https://saavn-extension.work06731.workers.dev`

| Endpoint | Response |
| --- | --- |
| `GET /api/search?q=<query>` | `{ tracks: [{ id, title, artist, duration, artworkURL, albumArtworkURL }] }` |
| `GET /api/stream?id=<trackId>` | `{ url, quality: "320kbps" }` |

CORS is `*`, so browser calls from GitHub Pages work.
`/api/album`, `/api/artist`, `/api/playlist`, `/api/lyrics` return 404 —
album/artist views are derived from search metadata, and lyrics are
unavailable. No endpoints or streams are invented.

## Features

- Home: hero, trending, featured moods, new releases, popular albums/artists,
  recommended, recently played, genres, daily discovery
- Explore + Discover Your Vibe mood collections (real API results)
- Search: debounced, recent history, Songs/Albums/Artists tabs, skeletons
- Album & artist pages derived from catalog metadata
- Global player: persistent across routes, shuffle, repeat off/all/one,
  queue (reorder/remove/play-next), full-screen player with artwork-derived
  background + visualizer, mobile mini-player, sleep timer, Media Session,
  expired-stream refetch
- Playlists: create/rename/describe/delete/reorder, artwork collage, persisted
- Library: liked songs, saved albums, followed artists, recently played
- Keyboard: Space, ←/→ seek, ↑/↓ volume, Ctrl/Cmd+K search
- Responsive: desktop sidebar, tablet collapsible, mobile bottom nav
- Accessibility: aria labels, focus rings, reduced-motion support

## Firebase (accounts + library sync)

VIBEIFY uses Firebase project **vibeify-musix** for optional accounts:

- **Auth** — **Continue with Google** (login and sign-up in one tap;
  first time creates the account, popup with redirect fallback) plus
  email/password login & sign-up (`src/store/auth.ts`, account modal in
  the header/sidebar). The app works fully logged out; the library then
  lives in localStorage only.
- **Realtime Database sync** — when logged in, liked songs, playlists,
  followed artists and saved albums sync to `users/{uid}/library`
  (`src/services/sync.ts`): pulled and merged (union, no duplicates) on
  login, pushed back debounced on every change.
- **Analytics** — started only where supported (`initAnalytics` guard).
- Config lives in `src/services/firebase.ts` and can be overridden with
  `VITE_FIREBASE_*` env vars (see `.env.example`). The Firebase web
  apiKey is client configuration, not a secret — security comes from
  Auth + database rules.

### One-time Firebase console setup

1. **Authentication → Sign-in method:** enable **Google** (for
   "Continue with Google") and **Email/Password**.
2. **Authentication → Settings → Authorized domains:** add your GitHub
   Pages domain (`vibeify.github.io`) if it is not listed.
3. **Realtime Database → Rules:** paste the admin rules from the
   "Admin section" below (each user only their own node; the admin
   account can read users/presence/stats).

Until step 1 is done, login shows a clear "not enabled yet" message and
the rest of the app keeps working.

## Admin section (only work06731@gmail.com)

The admin dashboard lives at `#/admin` and is visible **only** when
signed in with **work06731@gmail.com** (sidebar "Admin" link on
desktop, shield button in the mobile header). Anyone else sees
"Access denied". The client-side gate only hides UI — real security
is the RTDB rules below.

What the admin sees (live, via RTDB `onValue`):

- **Active now** — live presence sessions (logged-in users and
  guests), with name/email, current page, device/browser and how
  long they have been on the site. Presence is written to
  `presence/{sessionId}` with a 30s heartbeat and removed on
  disconnect.
- **Registered users** — everyone who has logged in
  (`users/{uid}/profile`: name, email, photo, provider, joined date,
  last seen, login count), with search/filter and CSV export.
- **Plays** — global total (`stats/plays`), plays today and today's
  top songs (`stats/days/{yyyy-mm-dd}`).
- **Song download** — the download button (full-screen player and
  song ⋯ menu) is restored **for the admin account only**; normal
  users never see it.

### Required RTDB rules

Firebase console → Realtime Database → Rules → paste → Publish:

```json
{
  "rules": {
    "users": {
      ".read": "auth !== null && auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true",
      "$uid": {
        ".read": "auth !== null && (auth.uid === $uid || auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true)",
        ".write": "auth !== null && auth.uid === $uid"
      }
    },
    "presence": {
      ".read": "auth !== null && auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true",
      "$session": {
        ".write": true
      }
    },
    "stats": {
      ".read": "auth !== null && auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true",
      ".write": true
    }
  }
}
```

Notes: presence/stats writes are open because guests (not logged in)
also count as active users and plays; reads of that data are
admin-only. If the rules are not pasted, the dashboard shows a clear
setup message instead of data.

## Develop

```bash
npm install
npm run dev
```

## Build

```bash
npm run build   # tsc + vite build -> dist/
npm run preview
```

Vite `base` is `/` — the site is served from the root of
`vibeify.github.io` (user-site repo `vibeify/vibeify.github.io`).

## Brand

- Ink `#171817` · Panel `#20211F` · Cream `#F2F0E9` · Fog `#A7A8A3`
- Cobalt `#3454A1` · Border `#30312E` · Silver `#B9BAB6`
- Display: Fraunces · UI: Inter
- Logo: original V + sound-wave mark (`public/favicon.svg`)

Unofficial fan project. Music catalog via Krishna's JioSaavn-compatible
worker (based on the JioSaavn API by Sumit Kolhe).
