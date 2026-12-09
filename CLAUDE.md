# Rotation board

Substitution planner for an amateur 6-a-side football team (5 outfield + 1 keeper, 2 × 25 min).
Used by the coach on a phone, pitch-side. Player names are Bulgarian; the interface is in English.
Hosted on GitHub Pages at **https://simosley.github.io/rotation-fantasy/** (repo `Simosley/rotation-fantasy`, branch `main`, root folder). Installable, works offline.

## Files
- `index.html`: the whole app (HTML, CSS and JavaScript in one file). No framework, no build step, no libraries.
- `sw.js`: service worker (offline copy). `manifest.webmanifest`: install details.
- `icons/`: app icons, drawn by `tools/make-icons.py` (`python tools/make-icons.py`, needs Pillow).
- `fonts/`: Onest and Unbounded woff2 (Latin + Cyrillic) with `OFL.txt`. No Google Fonts or any other website.
- `.nojekyll` (GitHub Pages serves files as they are), `.gitattributes` (LF line endings).
- `tests/check.mjs`: automated check of the planner, the team's rules, live re-planning, alerts, resume, back button, Backup/Restore, and the offline file list.
- `tests/phone.mjs`: layout check in real headless Chrome at 320 × 568, 320/375/412 px, 375 px dark mode and 568 × 320 landscape (not part of `npm test`).
- `PROJECT_NOTES.md`: team rules, squad, research, past fixes and the to-do list. Read it before planning a feature.

## Commands
- First time: `npm install`
- Check: `npm test` (must pass before any change counts as done). More thorough: `RUNS=10 npm test`
- Phone layout check (after layout changes): `npm i --no-save playwright-core` once, then `npm run check:phone`. It must report no offenders; look at the screenshots in `tests/screens/` (git-ignored).
- Run locally: open `index.html` in a browser. For anything with a service worker, serve the **parent** folder so the app lives under `/rotation-fantasy/` like on GitHub Pages, e.g. `npx http-server .. -p 8099 -c-1` and open http://localhost:8099/rotation-fantasy/ (`npm run check:phone` does this by itself).

## Rules the planner must always keep (the check tests these)
- At most one defender changes per switch. Half-time is exempt.
- No more players change at once than the plan's limit (Auto: 2, or 3 with 5+ reserves).
- Bench waits about 10 minutes at most; players marked Less may wait one shift longer.
- Everyone plays at least 15 minutes; no spell on the pitch under 5 minutes.
- Players with the same priority differ by at most one shift of minutes.
- More players never play less than Normal ones; Less players never more.

## Conventions
- Never use `window.confirm`, `alert` or `prompt`: the claude.ai viewer blocks them silently. Use the in-page `ask(message, okLabel)` dialog.
- Never change the storage key `sixaside-rotation-v2` or the hosting address `https://simosley.github.io/rotation-fantasy/`: it wipes everyone's saved squad. Add new state fields with defaults in the migration lines right after `let state = load() || {…}` (new `state.live` fields go in `liveDefaults()`).
- A new setting needs four edits: the state defaults, the migration lines, the settings change handler (it rebuilds `state.settings` through `normalizeSettings()`, so a missing field gets dropped; add it there too, Restore uses it), and `renderSettings()`. A setting that must not mark the plan out of date (like Sound alerts) gets its own listener instead of the shared selector list, and the shared handler copies its current value.
- Colours are CSS variables on `:root`, defined in all three `:root` blocks (light, and both dark-mode blocks).
- All paths are relative (`./sw.js`, `icons/…`), because the app lives under `/rotation-fantasy/`.
- Bump `APP_VERSION` in `index.html` on every release (shown in Match settings).
- Phone first: check at 320 px wide; inputs and selects 16 px or larger; tap targets at least 44 px.
- Every new planner rule or feature gets a scenario or assertion in `tests/check.mjs`.
- Keep "Make lineups" under ~300 ms on a desktop for 11 outfield players (the check prints the time and fails above 300 ms median).

## Service worker and updates
- Every file the page uses goes in `FILES` in `sw.js`. When a cached file other than `index.html` changes (icons, fonts, manifest) or a file is added, `npm test` fails and prints the new `ASSETS_HASH` to put in `sw.js`; that new name makes phones fetch the files again.
- `index.html` is "stored copy first, check in the background": an edit reaches phones one reload later, via the "New version ready · Reload" banner.
- Never reload the page automatically, and never show the update banner during a match (`inMatch()`: running, paused or half-time, until full time).
- Don't keep a fetch event alive for long in `sw.js` (`waitUntil`): a new worker can't finish activating until the old one's fetch events end.
- Caches are per origin (`simosley.github.io` is shared with other sites): only touch caches named `rota-…`.

## Sound, alerts and the back button
- Sound only starts after a tap (Kick off/Resume, Test sound, any tap while the clock runs, or a tap at a half-/full-time pause whose beeps haven't played: `pauseBeepPending()`). A beep that couldn't play is not counted: `delivered()` decides, and `liveStep()` retries on the next tick.
- With Sound alerts Off the app never takes the phone's audio (no `"playback"` session, no AudioContext), except for Test sound. Check `soundOn()` before `audioMatchMode(true)` / `audioUnlock()`.
- The screen is kept awake while the clock runs and through the half-time break (`wantAwake()`); released on Pause and at full time.
- `liveStep()` runs every 500 ms on every tab (clock, half/full-time pause, alerts, banner). Alert fields in `state.live` are shift start minutes (`ackAt`, `alertAt`, `warnedAt`), so they survive re-plans. `ackAt = 9999` marks a match settled after 3 hours (`settleOldMatch()`, at page load and whenever the page becomes visible). Only `setRunning()`, `adjustClock()`, `replan()` and Done create `state.live`.
- History is bounded: Match is the base entry; Squad/Live are one entry above it (switching between them replaces); an open dialog, picker or text box adds one more. Use `goTab()` to change tabs and `overlayOpened()/overlayClosed()` for anything that should close on Back. A reload keeps the history, so init reuses the entry it finds in `history.state` instead of adding one.

## Gotchas
- `generateCore()` serves both "Make lineups" and live re-planning (`replan()`): a scoring change in `evaluate()` affects both.
- A shift re-planned in its first minute (injury after its change was made) carries `prevOn`, the five really on the pitch then. "What changes now" is `diffShift()` / `onBefore()`, never `shifts[idx-1].on` directly; `madeDiff()` gives the planned change that was already made (results card, group-chat text). Such a shift is never a half-time start (`isHalfStart()`), so its replacement is "Change now".
- `planFor()` chooses the change interval and changes-at-once for Auto mode; `buildShifts()` splits each half into shifts.
- The live clock is based on `Date.now()` and saved in `state.live`, so it survives reloads and a locked screen.
- Player sets are bitmasks, so the rotation supports at most 31 outfield players.
- iPhone: no vibration at all; screen wake lock needs iOS 16.4+ in Safari and iOS 18.4+ as a home-screen app. Nothing runs while the phone is locked, so alerts need the screen on. The home-screen app has its own storage: set the squad up inside it (or Restore).
- jsdom (tests) has no `matchMedia`, `AudioContext`, `serviceWorker`, `clipboard`…: guard every optional browser API, and stub new ones in `openPage()`'s `beforeParse`. `openPage()` already offers a switchable `document.hidden` (`page.hidden`, run the 500-ms step with `page.step()`), a fake service worker (`sw: true`, `page.swMessage()`), a fake wake lock (`wakeLock: "grant"|"deny"`), `navigator.audioSession`, another user agent (`ua`) and history entries from an earlier load (`history`).
- A new risky path needs a test that fails when the path is broken: make the break on a scratch copy and run `PAGE=<copy> npm test`.

## Finishing a task
1. `npm test` passes (and `npm run check:phone` after layout changes).
2. Update "Fixed so far" and "To do" in `PROJECT_NOTES.md`.
3. Commit with a short message saying what changed for the coach.
