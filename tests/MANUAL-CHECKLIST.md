# VIBEIFY — Manual Live-Test Checklist

For live verification on https://vibeify.github.io/ after a deploy.
Automated tests (`npm test`) cover pure logic; everything below needs a
real browser, a real phone, or two accounts. Check each item on the
live site after refreshing. Do not mark an item passed from code alone.

## Auth
- [ ] Guest use: Home, search and playback work without login.
- [ ] Email login with a wrong password shows a clear error, no crash.
- [ ] Email login succeeds; liked songs and playlists from the account appear.
- [ ] Google login succeeds and returns to the site signed in.
- [ ] Refresh while signed in: no login/logout flicker, session stays.
- [ ] Logout: library falls back to this device's local library.
- [ ] Forgot-password email arrives and the reset link works.

## Search
- [ ] Search a song title: the exact song is first, not a cover/remix.
- [ ] Search an artist name: that artist's songs lead the results.
- [ ] Typo search (one letter wrong) still finds the intended song.
- [ ] Empty search and no-result search show clean empty states.
- [ ] Recent searches appear and can be re-run and cleared.

## Playback
- [ ] Play from Home, Search, Artist and Playlist: correct song plays.
- [ ] Mini-player and full player always show the same song and time.
- [ ] Pause/resume, seek forward/back, volume and mute all respond.
- [ ] Lyrics pill opens synced lyrics; active line stays centred and
      the word highlight never runs ahead of the voice.
- [ ] No three dots during silent/instrumental parts.
- [ ] Lock-screen / notification controls (phone) play, pause, next.
- [ ] Airplane-mode mid-song: buffering state, then recovery or a
      clear error — never a silent stuck spinner.

## Queue, shuffle, repeat
- [ ] Next/previous move through the queue in order.
- [ ] Previous after 3+ seconds restarts the song; before that it
      goes to the previous song.
- [ ] Shuffle never repeats the current song immediately.
- [ ] Repeat-one replays the same song; repeat-all wraps the queue;
      repeat-off stops at the end (or autoplay-similar continues if on).
- [ ] Queue page shows what will play next and matches reality.

## Library and sync
- [ ] Like/unlike, follow/unfollow, save album: state persists on refresh.
- [ ] Create, rename, delete a playlist; add/remove songs.
- [ ] Same account on a second device/browser: library appears there.
- [ ] Delete a playlist on one device: it stays deleted on the other
      (no resurrection after sync).
- [ ] Recently played shows each song once, most recent first.

## Party Mode (two accounts/devices)
- [ ] Host creates a party and gets an 8-character code.
- [ ] Guest joins with the code from a second account/device.
- [ ] Guest can suggest a song and vote once; voting again toggles
      the vote off, never double-counts.
- [ ] Guest cannot control playback or change party settings.
- [ ] Host play/pause/next syncs to the guest.
- [ ] Wrong/expired code shows a clear error.

## Download and offline gate
- [ ] Logged-out and normal users see no download option
      (unless download-for-all is on in Admin).
- [ ] Admin download completes on-site; no new tab, no exposed link.
- [ ] Offline save (where enabled) plays without network; removing
      it frees the entry.

## Admin (admin account only)
- [ ] Non-admin opening #/admin is denied.
- [ ] Killer switch on: listeners see maintenance, admin still enters;
      switch off restores the site. State survives refresh.
- [ ] Download-for-all and ad toggles save and survive refresh.
- [ ] Admin never sees ads; listeners see the house ad break as set.

## Layout and performance (360px, 390px, tablet, desktop)
- [ ] No overlap: sidebar/bottom nav, mini-player, cards, menus,
      toasts, modals, full player, lyrics.
- [ ] Long song/artist names truncate cleanly, buttons stay tappable.
- [ ] Home scrolls smoothly; rows load without the page sticking.
- [ ] Repeat visit loads fast (service-worker cache); a new deploy
      is picked up on refresh, not stuck on an old version.
- [ ] Offline reload shows the app shell / offline message, not a
      browser error page.

## Regression sweep
- [ ] No "320 kbps" text anywhere; quality is labelled HD.
- [ ] No Monetag or other third-party ad scripts.
- [ ] English only in the product UI.
- [ ] Copy lock: text cannot be selected/copied; search input works.
- [ ] Download App button still serves the current app version.
