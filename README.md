# VIBEIFY

**FEEL THE MUSIC.** — *Music has a new feeling.*

[![Live](https://img.shields.io/badge/live-vibeify.github.io-3454A1)](https://vibeify.github.io/)
[![React](https://img.shields.io/badge/React-19-171817)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3454A1)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-171817)](https://tailwindcss.com/)
[![Version](https://img.shields.io/badge/version-1.0.0-3454A1)](#)

A premium, full-featured music streaming web app crafted by **Krishna**
(BCA student & developer): real search and playback in up to **320 kbps**,
smart recommendations that learn your taste, synced word-by-word lyrics,
playlists, library sync and an editorial cobalt-on-ink design.

**Live:** https://vibeify.github.io/ · **Repo:** https://github.com/vibeify/vibeify.github.io

Every push to `main` deploys automatically via GitHub Actions
(`.github/workflows/deploy.yml`: checkout → setup-node → `npm ci` →
build → deploy to GitHub Pages).

## Features

- **Home** — time-aware greeting, Quick Picks, Continue Listening,
  **Made for You**, *Because you listened to…*, personalized Today's Mix,
  mood tiles, trending / albums / artists
- **Smart recommendations** — taste profile from likes, history, follows
  and listening stats; similar-artist clusters, 70% taste / 30% discovery,
  reason chips ("Because you like Arijit Singh"), smart radio & autoplay
- **Search** — debounced, ranked, top-artist card with real artist photo,
  Songs/Albums/Artists tabs, recent searches, recommended-for-you
- **Lyrics** — LRCLIB synced lyrics, side-by-side full-screen layout,
  9 animation styles (Light Sweep, Karaoke Fill, …), per-song sync adjust
- **Player** — persistent across routes, queue, shuffle, repeat,
  full-screen + mini player, sleep timer, playback speed, crossfade,
  Media Session, keyboard shortcuts (`?` for help), resume on reload
- **Audio quality** — Normal 96 / Medium 160 / High 320 kbps in Settings,
  switches mid-song without losing your place
- **Library** — liked songs, playlists (create/rename/reorder/cover
  collage), saved albums, followed artists, listening stats
- **Accounts** — Google + email login (Firebase Auth), library sync
  across devices (Realtime Database); fully usable logged out
- **Admin** — private dashboard for the owner: live active users,
  registered users, plays, top songs, CSV export (see below)
- **PWA** — installable, offline shell, app icons; responsive from
  mobile bottom-nav to desktop sidebar
- **Polish** — skeletons, empty/error states with retry, offline banner,
  focus rings, reduced-motion support, CSP + security hardening

## Stack

| Layer | Choice |
| --- | --- |
| UI | React 19 + TypeScript (strict) |
| Build | Vite 8, route-level code splitting |
| Styling | Tailwind CSS v4, Fraunces + Inter |
| Routing | React Router (HashRouter — GitHub Pages safe) |
| State | Zustand (persisted, validated localStorage) |
| Motion / icons | Framer Motion, Lucide |
| Audio | HTML5 Audio, single global engine |
| Accounts/sync | Firebase Auth + Realtime Database (lazy-loaded) |

## Architecture

```
src/
  app/          routes + lazy loaders (hover preload)
  components/   layout · player · cards · modals · common
  pages/        Home Explore Search Vibe Album Artist Library Playlist Admin
  services/     api (Saavn) · recommend · radio · lyrics (LRCLIB)
                artistImage (Deezer) · firebase · sync · admin · pwa
  store/        player · library · auth · settings · stats · ui (Zustand)
  hooks/        useTracks · useRecommendations · useArtistImage · useModalFocus
  styles/       design tokens + premium button/lyrics system
public/         favicon, PWA icons/manifest, service worker, robots, sitemap
```

## Data sources

| Source | Use |
| --- | --- |
| `saavn-extension.work06731.workers.dev` | `GET /api/search?q=` · `GET /api/stream?id=` (320 kbps; 96/160 via CDN variants) |
| Deezer API (JSONP) | Real artist photos — never a song poster |
| LRCLIB | Synced + plain lyrics |
| Firebase | Auth, library sync, presence, play stats |

Album/artist/playlist views are derived from catalog metadata — no
endpoints or streams are invented.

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
  guests), with display name only (no uid/email), page section,
  coarse device/browser and how long they have been on the site.
  Presence is written to `presence/{ephemeralSessionId}` with a 30s
  heartbeat and removed on disconnect.
- **Registered users** — everyone who has logged in
  (`users/{uid}/profile`: name, email, photo, provider, joined date,
  last seen, login count), with search/filter and CSV export.
- **Plays** — global total (`stats/plays`), plays today and today's
  top songs (`stats/days/{yyyy-mm-dd}`).
- **Song download** — the download button (full-screen player and
  song ⋯ menu) is restored **for the admin account only**; normal
  users never see it.

### Required RTDB rules

Firebase console → Realtime Database → Rules → paste → Publish.
These rules are hardened so nothing leaks and nothing can be wiped or
faked from outside: reads of users/presence/stats are admin-only
(verified email), each user can write only their own node, presence
writes must match the minimised shape (no uid/email/raw user-agent),
and play counters can only ever increment by 1 (no reset/inflate).

```json
{
  "rules": {
    "users": {
      ".read": "auth !== null && auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true",
      "$uid": {
        ".read": "auth !== null && (auth.uid === $uid || (auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true))",
        ".write": "auth !== null && auth.uid === $uid",
        "profile": {
          "name": { ".validate": "newData.isString() && newData.val().length <= 80" },
          "email": { ".validate": "newData.isString() && newData.val() === auth.token.email" },
          "photoURL": { ".validate": "newData.isString() && newData.val().length <= 500" },
          "provider": { ".validate": "newData.val() === 'google' || newData.val() === 'email'" },
          "createdAt": { ".validate": "newData.isNumber()" },
          "lastSeen": { ".validate": "newData.isNumber()" },
          "loginCount": { ".validate": "newData.isNumber() && newData.val() >= 1" },
          "$other": { ".validate": false }
        },
        "library": { ".validate": "newData.hasChildren()" },
        "$other": { ".validate": false }
      }
    },
    "presence": {
      ".read": "auth !== null && auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true",
      "$session": {
        ".write": true,
        ".validate": "newData.hasChildren(['name', 'guest', 'page', 'startedAt', 'lastSeen', 'device']) && newData.child('name').isString() && newData.child('name').val().length <= 60 && newData.child('guest').isBoolean() && newData.child('page').isString() && newData.child('page').val().matches(/^\\/[a-z]{0,24}$/) && newData.child('device').isString() && newData.child('device').val().length <= 40 && newData.child('startedAt').isNumber() && newData.child('lastSeen').isNumber()",
        "$other": { ".validate": false }
      }
    },
    "stats": {
      ".read": "auth !== null && auth.token.email === 'work06731@gmail.com' && auth.token.email_verified == true",
      "plays": {
        ".write": "newData.isNumber() && (data.exists() ? newData.val() === data.val() + 1 : newData.val() === 1)"
      },
      "days": {
        "$day": {
          "plays": {
            ".write": "newData.isNumber() && (data.exists() ? newData.val() === data.val() + 1 : newData.val() === 1)"
          },
          "songs": {
            "$song": {
              "count": {
                ".write": "newData.isNumber() && (data.exists() ? newData.val() === data.val() + 1 : newData.val() === 1)"
              },
              "title": {
                ".write": true,
                ".validate": "newData.isString() && newData.val().length <= 200"
              },
              "artist": {
                ".write": true,
                ".validate": "newData.isString() && newData.val().length <= 200"
              },
              "artwork": {
                ".write": true,
                ".validate": "newData.isString() && newData.val().length <= 500 && newData.val().matches(/^$|^https:\\/\\/[a-z0-9.-]+\\.saavncdn\\.com\\/.*$/)"
              },
              "$other": { ".validate": false }
            }
          },
          "$other": { ".validate": false }
        }
      },
      "$other": { ".validate": false }
    }
  }
}
```

Notes: presence/stats writes are open (but shape-locked above) because
guests (not logged in) also count as active users and plays; session
ids are unguessable per-tab UUIDs and reads are admin-only, so nobody
can list or target other sessions. If the rules are not pasted, the
dashboard shows a clear setup message instead of data. Also in the
Firebase console: Authentication → enable Google + Email/Password,
add authorized domain `vibeify.github.io`, and keep the RTDB in
locked mode (never test mode / public read-write).

## Develop

```bash
npm install
npm run dev        # local dev server
npm run typecheck  # tsc -b
npm run lint       # oxlint
npm run build      # typecheck + vite build -> dist/
npm run preview    # preview the production build
```

Vite `base` is `/` — the site is served from the root of
`vibeify.github.io` (user-site repo `vibeify/vibeify.github.io`).
Firebase config can be overridden with `VITE_FIREBASE_*` env vars
(see `.env.example`).

## Brand

- Ink `#171817` · Panel `#20211F` · Cream `#F2F0E9` · Fog `#A7A8A3`
- Cobalt `#3454A1` · Border `#30312E` · Silver `#B9BAB6`
- Display: Fraunces · UI: Inter
- Logo: original V + sound-wave mark (`public/favicon.svg`)

## Credits

Unofficial fan project by Krishna. Music catalog via a
JioSaavn-compatible worker, artist photos via Deezer, lyrics via LRCLIB.
All music rights belong to their respective owners.

## SEO & GitHub repo settings

Target query: **Vibeify** → https://vibeify.github.io/ (canonical root;
hash routes are not separately indexable, so `public/sitemap.xml` lists
only `/`). On-page: keyword title/meta, Open Graph + Twitter cards,
`en-IN` hreflang, JSON-LD (`WebSite` + `WebApplication` + `Organization`
with GitHub `sameAs`), crawlable `<noscript>` landing copy, `robots.txt`
allow-all with sitemap.

Recommended GitHub repo settings (Settings → General / About ⚙️):

- **Description:** `VIBEIFY — Feel the Music. Free music streaming web app: 320 kbps songs, synced lyrics, smart recommendations & playlists. Built with React + TypeScript.`
- **Website:** `https://vibeify.github.io/`
- **Topics:** `music-streaming`, `react`, `typescript`, `tailwindcss`, `pwa`, `lyrics`, `playlists`, `vite`, `firebase`, `bollywood`, `punjabi-music`

Search Console: property `https://vibeify.github.io/` is verified —
submit `https://vibeify.github.io/sitemap.xml` under Sitemaps and use
URL Inspection → Request indexing on the homepage after each big deploy.
