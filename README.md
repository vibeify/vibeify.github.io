<div align="center">

<img src="public/icons/icon-512.png" alt="VIBEIFY logo" width="120" height="120" />

# VIBEIFY

### FEEL THE MUSIC.

*Music has a new feeling.*

[![Live Demo](https://img.shields.io/badge/▶_Live_Demo-vibeify.github.io-3454A1?style=for-the-badge)](https://vibeify.github.io/)
[![React](https://img.shields.io/badge/React-19-171817?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3454A1?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-171817?style=for-the-badge&logo=vite&logoColor=FFD62E)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-171817?style=for-the-badge&logo=tailwindcss&logoColor=38BDF8)](https://tailwindcss.com/)
[![PWA](https://img.shields.io/badge/PWA-Installable-3454A1?style=for-the-badge)](https://vibeify.github.io/)
[![License](https://img.shields.io/badge/License-MIT-171817?style=for-the-badge)](#-license)

**[🌐 vibeify.github.io](https://vibeify.github.io/)** — a premium, full-featured music
streaming web app. Real search and playback in **HD**, recommendations
that learn your taste, synced word-by-word lyrics, and an editorial
cobalt-on-ink design — all in the browser, installable as an app.

</div>

---

## ✨ Features

| | |
|---|---|
| 🎧 **High-quality audio** | Normal / Medium / High **HD** — switch quality mid-song without losing your place, with true crossfade + gapless playback |
| 🎤 **Synced lyrics** | Word-by-word karaoke with **9 animation styles** (Light Sweep, Karaoke Fill, Neon, Wave…), side-by-side full-screen layout, per-song sync adjust |
| 🧠 **Smart recommendations** | Taste profile from your likes, history and follows — *Made for You*, *Because you listened to…*, personalized Today's Mix, smart radio & autoplay |
| 🔍 **Powerful search** | Ranked results, top-artist card with real artist photos, voice search, recent & trending searches |
| 📚 **Your library** | Liked songs, playlists with cover collages, saved albums, followed artists, listening stats & weekly chart |
| 🎨 **Accent themes** | Cobalt, Emerald, Amber, Rose, Violet — one tap re-skins the whole app |
| 🎛️ **Pro player** | Queue with drag-reorder, shuffle, repeat, crossfade + gapless, playback speed, sleep timer with gentle fade-out, keyboard shortcuts, Media Session, resume on reload |
| 🤖 **AI DJ** | Pick a mood — a taste-aware set is sequenced warm-up → peak → cool-down and blended like a DJ |
| 🎉 **Party Mode** | Share a link, friends add songs and vote in a live queue; most-voted plays first, guests can listen along |
| 📻 **Song Radio** | Any song or artist becomes a personal station from similar artists + your taste |
| ⬇️ **Offline downloads** | Save songs on-device and play them with no network |
| 🏆 **Listening Wrapped** | Your stats as a premium shareable card, plus lyrics share cards |
| 🔗 **Share songs** | Deep links that open straight into a song page |
| 📦 **Playlist import/export** | Take your playlists anywhere as JSON |
| 👤 **Optional accounts** | Google / email sign-in with library sync across devices — fully usable logged out |
| 🛡️ **Owner dashboard** | Private admin area for live audience & listening insights |
| 📱 **PWA** | Installable, offline shell, responsive from mobile bottom-nav to desktop sidebar |

## 🛠️ Tech Stack

| Layer | Choice |
|---|---|
| UI | React 19 + TypeScript (strict) |
| Build | Vite 8 · route-level code splitting · vendor chunks |
| Styling | Tailwind CSS v4 · Fraunces (display) + Inter (UI) |
| Routing | React Router (hash routing — static-host friendly) |
| State | Zustand — persisted, validated local storage |
| Motion & icons | Framer Motion · Lucide |
| Audio | HTML5 Audio, single global engine |
| Accounts & sync | Firebase Auth + Realtime Database (lazy-loaded) |
| Hosting | GitHub Pages via GitHub Actions |

## 🏗️ Architecture

```
src/
├── app/          Routes + lazy loaders (hover preload)
├── components/   Layout · player · cards · modals · common UI
├── pages/        Home · Explore · Search · Album · Artist
│                 Library · Playlist · Track · Vibe · Admin
├── services/     Catalog API · recommendations · radio · lyrics
│                 artist photos · accounts · sync · PWA
├── store/        Player · library · auth · settings · stats · UI
├── hooks/        Data fetching · recommendations · modal focus
└── styles/       Design tokens + premium button / lyrics system
public/           Favicon · PWA icons & manifest · service worker
```

**Design principles:** one global audio engine, no fake data, graceful
fallbacks everywhere (skeletons, empty/error states with retry, offline
banner), reduced-motion support, and a strict Content-Security-Policy.

## 🚀 Getting Started

```bash
# 1. Clone
git clone https://github.com/vibeify/vibeify.github.io.git
cd vibeify.github.io

# 2. Install
npm install

# 3. Run
npm run dev
```

Open the local URL Vite prints — the app works out of the box.
Accounts/sync are optional: to enable them on your own deployment,
copy `.env.example` to `.env` and fill in **your own** project values:

```bash
cp .env.example .env   # then edit with your own config
```

> 🔒 Never commit a real `.env` — it's git-ignored for a reason.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Local dev server with HMR |
| `npm run build` | Typecheck + production build → `dist/` |
| `npm run preview` | Preview the production build |
| `npm run typecheck` | TypeScript project check |
| `npm run lint` | Lint with oxlint |

## 🎨 Design System

| Token | Value | Role |
|---|---|---|
| Ink | `#171817` | Background |
| Panel | `#20211F` | Cards & surfaces |
| Cream | `#F2F0E9` | Primary text |
| Fog | `#A7A8A3` | Secondary text |
| **Cobalt** | `#3454A1` | Accent |
| Border | `#30312E` | Dividers |
| Silver | `#B9BAB6` | Muted highlights |

Typography: **Fraunces** for display, **Inter** for UI.
Logo: an original V + sound-wave mark.

## 🎉 Party Mode database rules

Party Mode syncs through Firebase Realtime Database at `parties/{code}`.
Add this node to the existing RTDB rules (keeping `config`, `users`,
`presence` and `stats` exactly as they are) and publish — until then the
app clearly falls back to a same-browser local party:

```json
"parties": {
  "$code": {
    ".read": "$code.matches(/^[A-Z0-9]{6}$/)",
    ".write": "$code.matches(/^[A-Z0-9]{6}$/) && (!data.exists() || data.child('expiresAt').val() > now)",
    "hostId": { ".validate": "newData.isString() && newData.val().length <= 64" },
    "hostName": { ".validate": "newData.isString() && newData.val().length <= 40" },
    "createdAt": { ".validate": "newData.isNumber()" },
    "expiresAt": { ".validate": "newData.isNumber() && newData.val() <= now + 43200000" },
    "ended": { ".validate": "newData.isBoolean()" },
    "items": {
      "$item": {
        "addedBy": { ".validate": "newData.isString() && newData.val().length <= 40" },
        "addedById": { ".validate": "newData.isString() && newData.val().length <= 64" },
        "addedAt": { ".validate": "newData.isNumber()" }
      }
    },
    "$other": { ".validate": false }
  }
}
```

Knowing the 6-character code is the invitation — anyone with the link
can add songs and vote until the party expires (12 hours).

## 🗺️ Roadmap

- [ ] Collaborative playlists
- [ ] Listening-history insights & yearly recap
- [ ] More lyrics animation styles
- [ ] Desktop app wrapper

## 🤝 Contributing

Issues and pull requests are welcome. Please keep the design system
intact (ink + cobalt, Fraunces + Inter), run `npm run typecheck` and
`npm run lint` before opening a PR, and never commit secrets or real
config values.

## 🙏 Credits

Crafted by **Krishna** — BCA student & developer.
Artist photos and lyrics are provided by public music APIs.
VIBEIFY is an unofficial fan project; all music rights belong to
their respective owners.

## 📄 License

Released under the [MIT License](https://opensource.org/license/mit) —
the code is free to learn from and build on. Music content is not
covered by this license.

---

<div align="center">

**VIBEIFY** · *Feel the music.* 🎶

[Live Demo](https://vibeify.github.io/) · [Report an issue](https://github.com/vibeify/vibeify.github.io/issues)

</div>
