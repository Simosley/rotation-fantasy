# Rotation board

Substitution planner for an amateur 6-a-side football team (5 outfield + 1 keeper, 2 × 25 min).
Used by the coach on a phone, pitch-side. Player names are Bulgarian; the interface is in English.
Hosted on GitHub Pages at **https://simosley.github.io/rotation-fantasy/** (repo `Simosley/rotation-fantasy`, branch `main`, root folder). Installable, works offline.

## Files
- `index.html`: the whole app (HTML, CSS and JavaScript in one file). No framework, no build step, no libraries. Four tabs: Match, Squad, Live and Pay (split the pitch cost and mark who has paid, spec 03; `renderPay()`, `payView()`, `state.pay`).
- `sw.js`: service worker (offline copy). `manifest.webmanifest`: install details.
- `icons/`: app icons, drawn by `tools/make-icons.py` (`python tools/make-icons.py`, needs Pillow).
- `fonts/`: Onest and Unbounded woff2 (Latin + Cyrillic) with `OFL.txt`. No Google Fonts or any other website.
- `.nojekyll` (GitHub Pages serves files as they are), `.gitattributes` (LF line endings).
- `tests/check.mjs`: automated check of the planner, the team's rules, live re-planning, alerts, resume, back button, Backup/Restore, the Reload tap, the locked-screen sound test, the Pay tab, and the offline file list.
- `tests/sw.mjs`: `sw.js` run in Node's `vm` with fake caches, fetch, clients and timers (install, activate, messages, the page check and its time limit, `"dropChecks"`, other files). Part of `npm test`.
- `tests/phone.mjs`: layout check in real headless Chrome at 320 × 568, 320/375/412 px, 375 px dark mode and 568 × 320 landscape (the lock-test block and the Pay tab included), then the update part: the real update flow on a temp copy of the app (not part of `npm test`).
- `PROJECT_NOTES.md`: team rules, squad, research, past fixes and the to-do list. Read it before planning a feature.

## Commands
- First time: `npm install`
- Check: `npm test` (must pass before any change counts as done; runs `check.mjs`, then `sw.mjs`). More thorough: `RUNS=10 npm test`
- Another copy: `PAGE=<file> node tests/check.mjs` (an `index.html`), `SW=<file> node tests/sw.mjs` (a `sw.js`), `APP_DIR=<folder> PARTS=update npm run check:phone` (a folder with `index.html`, `sw.js`, the manifest, `icons/`, `fonts/`). Use these for deliberate breaks; never break the repository's files.
- Phone layout check (after layout changes, and after any change to `sw.js` or the update code): `npm i --no-save playwright-core` once, then `npm run check:phone` (about 80 s; `PARTS=layout` or `PARTS=update` runs one part). It must report no offenders; look at the screenshots in `tests/screens/` (git-ignored). The update part copies the app to a temp folder, serves it on port 8100 (`PORT` + 1) and edits the copy, never the repository.
- Run locally: open `index.html` in a browser. For anything with a service worker, serve the **parent** folder so the app lives under `/rotation-fantasy/` like on GitHub Pages, e.g. `npx http-server .. -p 8099 -c-1` and open http://localhost:8099/rotation-fantasy/ (`npm run check:phone` does this by itself).

## Rules the planner must always keep (the check tests these)
- At most one defender changes per switch. Half-time is exempt.
- No more players change at once than the plan's limit (Auto: 2, or 3 with 5+ reserves).
- Bench waits about 10 minutes at most; players marked Less may wait one shift longer.
- Everyone plays at least 15 minutes; no spell on the pitch under 5 minutes.
- Players with the same priority differ by at most one shift of minutes.
- More players never play less than Normal ones; Less players never more.

## Conventions
- Never use `window.confirm`, `alert` or `prompt`: the claude.ai viewer blocks them silently. Use the in-page `ask(message, yes, alt)` dialog: with two arguments it resolves `true`/`false` (two buttons side by side); a third argument adds a button (`#askAlt`, the three stack) and it resolves `true`, `"alt"` or `false`. Cancel, the backdrop, Back and a tab change always give `false`.
- Never change the storage key `sixaside-rotation-v2` or the hosting address `https://simosley.github.io/rotation-fantasy/`: it wipes everyone's saved squad. Add new state fields with defaults in the migration lines right after `let state = load() || {…}` (new `state.live` fields go in `liveDefaults()`).
- A new setting needs four edits: the state defaults, the migration lines, the settings change handler (it rebuilds `state.settings` through `normalizeSettings()`, so a missing field gets dropped; add it there too, Restore uses it), and `renderSettings()`. A setting that must not mark the plan out of date (like Sound alerts) gets its own listener instead of the shared selector list, and the shared handler copies its current value.
- Colours are CSS variables on `:root`, defined in all three `:root` blocks (light, and both dark-mode blocks).
- Money (Pay tab) is in whole cents, never floats: `parseEur()` builds cents from the regex groups, `fmtEur()` shows them. Shares are rounded up to the next 50 cents (`shareCents()`).
- Dates: `dayOf(Date.now())` (local `YYYY-MM-DD`) and `dayText()` (fixed English names). Never `new Date()` without an argument (the check's fake clock only replaces `Date.now`), `toISOString()` (UTC: yesterday in Sofia after midnight) or `toLocaleDateString()`.
- `window.rotaPay` (the Pay tab's pure helpers: `shareCents`, `parseEur`, `fmtEur`, `costText`, `dayOf`, `dayText`, `payView`, `payText`) is the only thing the script puts on `window`, for the tests. Nothing that changes state goes on it.
- The Pay tab never calls `markStale()` and never creates `state.live`. `markStale()` calls `payFollow()`, so the payment sheet follows Match on every attendance and squad change (unless the sheet is from an earlier day: frozen). A new tab goes in `TABS` (used by `currentTab()`, `showTab()` and the init history check) and in the `tab()` helper of `check.mjs`.
- All paths are relative (`./sw.js`, `icons/…`), because the app lives under `/rotation-fantasy/`.
- Bump `APP_VERSION` in `index.html` on every release (shown in Match settings).
- Phone first: check at 320 px wide; inputs and selects 16 px or larger; tap targets at least 44 px.
- Every new planner rule or feature gets a scenario or assertion in `tests/check.mjs`.
- Keep "Make lineups" under ~300 ms on a desktop for 11 outfield players (the check prints the time and fails above 300 ms median).

## Service worker and updates
- Every file the page uses goes in `FILES` in `sw.js`. When a cached file other than `index.html` changes (icons, fonts, manifest) or a file is added, `npm test` fails and prints the new `ASSETS_HASH` to put in `sw.js`; that new name makes phones fetch the files again.
- `index.html` is "stored copy first, check in the background": an edit reaches phones one reload later, via the "New version ready · Reload" banner.
- Never reload the page automatically, and never show the update banner during a match (`inMatch()`: running, paused or half-time, until full time).
- Don't keep a fetch event alive for long in `sw.js` (`waitUntil`): a new worker can't finish activating until the old one's fetch events end. The background page check gives up after `PAGE_CHECK_MS` (10 s, `sw.js`): the promise given to `waitUntil` races a time limit, so it ends whatever the platform does with the abort, and an expired check stores and sends nothing. The first open (nothing stored) has no limit, on purpose. Accepted limit: under about 31 kbit/s a changed `index.html` (~39 KB gzipped) can't arrive in 10 s and arrives on a better connection; a release that changes `sw.js` or the hash still arrives through the install step, which has no limit.
- The Reload tap (`reloadForUpdate()`): first `"dropChecks"` to the controlling (old) worker, which ends its running page checks at once, then `"skipWaiting"` to the waiting worker; the banner says "Updating…" until the reload; the fallback reload waits `UPDATE_FALLBACK_MS` (12 s = `PAGE_CHECK_MS` + 2 s), so when the controlling worker has the limit (2026.12.2 and later) the fallback can never start a second check in front of the activation. Keep the two numbers in step. A worker older than 2026.12.2 has neither the limit nor `"dropChecks"`: the update *to* 2026.12.2 on a hung connection still needs good signal (measured, review 02-04 G3). The limit stays for a browser where the abort or the message doesn't end the event, and for a page closed without a tap. A reload skipped because a match started after the tap (`reloadNow()`) also cancels the fallback timer.
- Caches are per origin (`simosley.github.io` is shared with other sites): only touch caches named `rota-…`.

## Sound, alerts and the back button
- Sound only starts after a tap (Kick off/Resume, Test sound, any tap while the clock runs, or a tap at a half-/full-time pause whose beeps haven't played: `pauseBeepPending()`). A beep that couldn't play is not counted: `delivered()` decides, and `liveStep()` retries on the next tick.
- With Sound alerts Off the app never takes the phone's audio (no `"playback"` session, no AudioContext), except for Test sound and the locked-screen test. Check `soundOn()` before `audioMatchMode(true)` / `audioUnlock()`.
- The locked-screen sound test (Match settings, Tests A, B, C) is an experiment for spec 04 (real alerts with the phone locked; "spec 03" in the files under `specs/02-…` means that work); the match alerts don't use it. It stays out of matches: its buttons are disabled while `inMatch()`, and Kick off (`setRunning(true)`), +1', a re-plan or Done end a running test. While it runs, or while Test A's sound unlock is pending (`ltStarting`), `audioMatchMode(false)` is ignored (first line of `audioMatchMode`), so Test sound, Sound alerts Off, Make lineups, Reset clock, full time and `settleOldMatch()` can't give the audio back in the middle of it; its own end clears `lockTest` first. It has no timer of its own: `lockTestStep()` runs at the top of `liveStep()`. Late sound never plays: on return (and after a step gap over 3 s; for Test A on every step) the audio clock / track position is compared with the wall clock and cut. `beep()` and the test share `schedulePattern()`; `beep()`'s times, pitches and gains are pinned in `check.mjs` ("beep patterns (pinned)").
- The screen is kept awake while the clock runs and through the half-time break (`wantAwake()`); released on Pause and at full time.
- `liveStep()` runs every 500 ms on every tab (clock, half/full-time pause, alerts, banner). Alert fields in `state.live` are shift start minutes (`ackAt`, `alertAt`, `warnedAt`), so they survive re-plans. `ackAt = 9999` marks a match settled after 3 hours (`settleOldMatch()`, at page load and whenever the page becomes visible). Only `setRunning()`, `adjustClock()`, `replan()` and Done create `state.live`.
- History is bounded: Match is the base entry; Squad/Live/Pay are one entry above it (switching between them replaces); an open dialog, picker or text box adds one more. Use `goTab()` to change tabs and `overlayOpened()/overlayClosed()` for anything that should close on Back. A reload keeps the history, so init reuses the entry it finds in `history.state` instead of adding one.

## Gotchas
- `generateCore()` serves both "Make lineups" and live re-planning (`replan()`): a scoring change in `evaluate()` affects both.
- A shift re-planned in its first minute (injury after its change was made) carries `prevOn`, the five really on the pitch then. "What changes now" is `diffShift()` / `onBefore()`, never `shifts[idx-1].on` directly; `madeDiff()` gives the planned change that was already made (results card, group-chat text). Such a shift is never a half-time start (`isHalfStart()`), so its replacement is "Change now".
- `planFor()` chooses the change interval and changes-at-once for Auto mode; `buildShifts()` splits each half into shifts.
- The live clock is based on `Date.now()` and saved in `state.live`, so it survives reloads and a locked screen.
- Player sets are bitmasks, so the rotation supports at most 31 outfield players.
- iPhone: no vibration at all; screen wake lock needs iOS 16.4+ in Safari and iOS 18.4+ as a home-screen app. Nothing runs while the phone is locked, so alerts need the screen on. The home-screen app has its own storage: set the squad up inside it (or Restore).
- jsdom (tests) has no `matchMedia`, `AudioContext`, `serviceWorker`, `clipboard`…: guard every optional browser API, and stub new ones in `openPage()`'s `beforeParse`. `openPage()` already offers a switchable `document.hidden` (`page.hidden`, run the 500-ms step with `page.step()`), a fake service worker (`sw: true`, or `"waiting"`/`"installing"` for a new worker; `page.swMessage()`, posted messages in `page.swPosted`), a fake wake lock (`wakeLock: "grant"|"deny"`), `navigator.audioSession`, another user agent (`ua`) and history entries from an earlier load (`history`). Audio: the fake context's `currentTime` follows the fake clock while it is running; `page.audioSession.history` keeps every session type set; oscillators record `{hz, type, start, stop, at}` and what they are connected to (`page.audible(rec)`), gains their ramps; `audio: false` removes Web Audio. A fake `Audio` element (`page.audios`, `audioPlay: "reject"`), `URL.createObjectURL` (`page.blobs`, read them with `page.blobBytes()`), `revokeObjectURL` (`page.revoked`), `navigator.mediaSession` and `MediaMetadata`. The fake clock does not move timers: anything timed must work from `Date.now()` in the 500-ms step.
- A new risky path needs a test that fails when the path is broken: make the break on a scratch copy and run `PAGE=<copy> node tests/check.mjs` (or `SW=` / `APP_DIR=`, see Commands).
- The speed check ("Make lineups" under 300 ms median) sits close to the limit on a busy desktop (270–300 ms measured in December 2026): a single 300-something reading while other work runs is load, not a regression; run it again on an idle machine.

## Finishing a task
1. `npm test` passes (and `npm run check:phone` after layout changes).
2. Update "Fixed so far" and "To do" in `PROJECT_NOTES.md`.
3. Commit with a short message saying what changed for the coach.
