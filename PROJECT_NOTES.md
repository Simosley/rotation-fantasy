# Rotation board – project notes

Handoff notes for the 6-a-side substitution planner. Read this first in any new session.

## What it is

- One self-contained web page: `index.html` (all HTML, CSS and JavaScript in one file; it was called `rotation.html` before).
- Plans substitutions for an amateur 6-a-side team: 5 outfield players rotate, 1 keeper.
- Hosted on GitHub Pages at **https://simosley.github.io/rotation-fantasy/** (repo `Simosley/rotation-fantasy`, branch `main`, root folder). It used to be a claude.ai artifact (version 11); squad edits made there are re-entered by hand (different address).
- A phone app: installs to the home screen, works offline (service worker `sw.js`), fonts and icons are stored with it. No backend, no login.
- Everything the coach saves (squad, settings, last plan, live clock) lives in the phone's browser storage under the key `sixaside-rotation-v2`. **Changing that key, or the web address, wipes everyone's saved data.** Backup / Restore (a `ROTA1:…` text line) moves the squad between phones.

## Team rules and decisions

- Match: 2 × 25 minutes. Formation 2-1-2 (2 DEF, 1 MID, 2 FWD). 1-2-2 and 2-2-1 also supported.
- Keeper is picked before the match and isn't part of the rotation. Option: a different keeper in the second half.
- Top players play "a bit more" (priority **More**): Тишо, Ерик, Боби.
- Добо (the president) is happy to play less (priority **Less**).
- Цецо is usually a defender.
- Never change two defenders at the same moment (one defender change per switch). Half-time is exempt.
- At most 2 changes at once by default; Auto allows 3 when there are 5+ reserves, to avoid changes every 3 minutes.
- Bench waits about 10 minutes at most (Less players may wait one shift longer).
- Everyone plays at least 15 minutes. No spells on the pitch shorter than 5 minutes.
- Within the same priority group, minutes differ by at most one shift (5 min).
- Second half starts with a different five (on by default).

## Squad (default)

| # | Name | Main | Also plays | Priority |
|---|---|---|---|---|
| 1 | Жорката | GK | | |
| 23 | Веско | GK | | |
| 4 | Папукчиев | DEF | | Normal |
| 5 | Ерик | DEF | MID | More |
| 13 | Добо | DEF | | Less |
| 17 | Симеон | DEF | | Normal |
| 3 | Тишо | MID | FWD | More |
| 7 | Цецо | DEF | MID | Normal |
| 10 | Боби | MID | FWD | More |
| 8 | Ясен | FWD | MID | Normal |
| 18 | Ники | FWD | | Normal |
| 69 | Динко | FWD | | Normal |
| 72 | Алекс | FWD | | Normal |

## Best settings (what Auto picks)

Tested by simulating every combination of change interval (3–8 min) and changes at once (1–3).

| Outfield players | Change every | Players at once | Stoppages | Longest wait | Avg spell | Minutes if all equal |
|---|---|---|---|---|---|---|
| 6 (1 reserve) | 8 min | 1 | 4 | 8–9' | – | ~42' |
| 7 (2 reserves) | 8 min | 2 | 4 | 9' | – | ~36' |
| 8 (3 reserves) | 5 min | 2, then 1 | 8 | 10' | ~11' | 30–35' |
| 9 (4 reserves) | 5 min | 2 | 8 | 10' | ~10' | 25–30' |
| 10 (5 reserves) | 5 min | 3, then 2 | 8 | 10' | ~8' | 25' |
| 11 (6 reserves) | 5 min | 3 | 8 | 10' | ~7' | 20–25' |

Why: squad size fixes the on/off ratio (5 on for every R off). Settings only decide how it's sliced. Futsal research points to spells of roughly 5–12 minutes with similar rest; rest beyond ~10 minutes lets players cool down.

## Features (current version)

- **Match tab:** who's here, keeper (and optional second-half keeper), must-start picks, settings, plan box explaining the rotation, Make lineups.
- **Results:** a pitch card per shift with "⬆ X for ⬇ Y" changes and position moves, playing-time table, Shuffle again, Copy for group chat (lineup, changes, bench per interval, minutes).
- **Settings:** half length, changes Auto/Fixed, change interval, max changes at once (Auto/1/2/3), rotation style (Flexible / Units, fixed order), different second-half five, formation.
- **Units, fixed order:** a defence group and an attack group; in each group, the longest on comes off and the longest waiting comes on. Groups are balanced by priority weight and kept small enough for short waits.
- **Live tab:** match clock (Kick off / Pause / ±1'), auto-pause at half-time and full time, next-change card with countdown, current five on a pitch, bench with "on at" times, minutes so far, Injury / leaving and Late arrival (re-plans the rest of the match from the current minute, from the five really on the pitch), screen kept awake while running and through half-time.
- **Change alerts (work on iPhone):** beeps through Web Audio (unlocked by Kick off or any tap): three beeps when a change is due, repeated every 30 s until **Done** (3 repeats at most, none in a shift's last 40 s), one short beep 30 s before, two long beeps at half-time and full time (if they couldn't play, a tap within a minute plays them). The "Change now" card flashes and stays until Done (a newer change replaces it; never after full time); an injury re-plan shows its replacement as "Change now", also in the first minute of the match or of a shift. Vibration on Android. On iOS 17+ the beeps play with the silent switch on (only during a match, and only with Sound alerts On).
- **Live status row** (under the change card, so Done stays on screen on small phones): Sound on/off, Test sound, and whether the screen is being kept awake ("This phone may lock its screen… Set Auto-Lock to Never").
- **Works from any tab:** clock, half-time pause and alerts keep running on Match/Squad; a header banner shows "Change now · Open Live", "Half-time · See changes", or the clock and next change.
- **Resume mid-match:** reopening the app during a match opens Live at the right time (a reload adds no Back steps); a match left for more than 3 hours is settled quietly, also when the app was kept in memory.
- **Settings:** also Sound alerts On/Off (never marks the plan out of date) with Test sound, and the app version.
- **Squad tab:** edit names, numbers, main and extra positions, priority (More / Normal / Less), add/remove players, reset to default, **Back up squad** / **Restore from backup** (the preview says if a player was left out or changed).
- **Phone app:** install hint on Match (iPhone: Safari → Share → Add to Home Screen; Android Chrome: Install button), offline, "New version ready · Reload" banner after an update (never during a match, half-time included), Share button for the plan, Android Back button (closes boxes, then goes to Match, then leaves), "Working…" while planning, 44-px tap targets, 16-px inputs, smaller header on phones, long names wrap in pitch tokens.

## How the planner works (for future code changes)

- `planFor()` picks the change interval L and max changes X from the number of reserves (Auto), keeping the longest wait ≤ 10 min with the fewest stoppages (3 at once costs extra).
- `generateCore()` is the planner: tries all 5-player combinations per shift, builds many greedy plans, scores them, then improves the best with swap moves. It can continue a match in progress (minutes played so far, current five), which is how Live re-planning works.
- The score (`evaluate()`) penalises: distance from each player's target minutes, below 15', long bench waits, spells under 5', uneven spells, too many changes at once, two defenders at once, position switches, many different defensive pairs, same five starting both halves, unfair minutes within a priority group, More playing less than Normal, Less playing more than Normal, and (units mode) breaking the fixed order.
- `computeTargets()` shares the minutes by priority weight (More 1.3, Normal 1, Less 0.55) with a floor and a cap.
- Never use `window.confirm()`: it's silently blocked inside the claude.ai viewer. Use the in-page `ask()` dialog.

## Fixed so far (worth knowing)

- Long bench waits with 8-minute changes → Auto interval.
- Less player playing as much as others → Less can wait one shift longer, lower weight.
- Unequal minutes between equal players (25' vs 35') → fairness rule strengthened.
- Short 3–4 minute cameos → minimum spell of 5 minutes.
- Pop-up confirmations silently blocked in the claude.ai page (Injury, Late arrival, Reset clock, removing a player did nothing) → in-page confirmation box.
- "Change now" showed for only 45 seconds with vibration as the only alert (nothing on iPhone) → beeps, flashing card, stays until Done.
- Page blank on a slow connection (Google Fonts) and no offline use → fonts stored with the app, service worker.
- "Copied" shown even when copying failed → says Copied only when it worked, otherwise a box to copy by hand.
- Clock and half-time pause only ran while the Live tab was open → they run on every tab.
- Two overlapping screen-awake requests could leave a lock held → one request at a time; the Live tab says when the screen can't be kept awake.
- Injury in the very first minute of the match crashed the re-plan → fixed.
- Tabs overlapped at 150% text size → they wrap.
- Code review 01-04 (December 2026):
  - Injury in the first minute of a shift (0:30, 25:30, or after Done): no "Change now", or a card that brought on a player already on the pitch → the shift keeps the five really on the pitch (`prevOn`) and is planned from it; the card shows exactly the replacement, the results card and group-chat text show the planned change, the injury, then the replacement.
  - Half-time / full-time beep lost when sound wasn't unlocked yet → a tap within a minute plays it.
  - "Change now" and Done below the fold on a 320 × 568 phone → status row moved under the card; volume hint hidden while the clock runs.
  - "Match settings" was a 32-px tap target → 44 px.
  - Each reload on Live added a Back step → init reuses the history entry.
  - "A live match is in progress" asked a week after full time → only during a match (`inMatch()`); the update banner also waits for the whole match.
  - The service worker answered every address in the folder with the app → only the app's own address.
  - Injury picker crashed for a player removed from the squad mid-match; the re-plan dropped such players → they stay in the plan.
  - Restore froze on a long pasted message; players without a name were dropped silently → quick, and the preview says what was left out or changed.
  - A sound unlock that never finished on iPhone was retried on the same dead context → given 800 ms, then a new one.
  - An old match kept in memory (home-screen app) beeped at half-time days later → settled when the app is shown again.
  - Sound alerts Off still paused the coach's music → the app leaves the phone's audio alone.
  - Screen could lock during half-time → kept awake until "Start 2nd half".
  - Max changes "2 players" turned back into Auto after a reload → kept.
  - "Make lineups" failing showed nothing → "Couldn't make lineups. Try again."

## Mobile review (December 2026)

Tested on emulated iPhone SE, iPhone 13, Pixel 7, Galaxy; reviewed by a second model.

- No sideways scrolling down to 320px; no errors. Making lineups ~1.2 s on a slow phone.
- **iPhone Safari tab:** works; screen stays awake on iOS 16.4+; no vibration on any iPhone; saved data can be wiped after 7 days of Safari use without opening the site.
- **iPhone home-screen app:** best for iPhone; exempt from the 7-day wipe; screen-awake needs iOS 18.4+; storage separate from Safari (set the squad up inside the app).
- **Android Chrome:** works fully.
- **claude.ai link:** OK for planning; screen-awake was blocked in testing.

## To do (priority order)

1. **Before the first match, on the coach's phones (device checks):**
   - iPhone: Test sound with the silent switch on; a due change beeps after unlocking the phone (at once or on the first tap); the screen stays on, also through half-time (iOS 18.4+ for the home-screen app); the installed app opens in airplane mode; with Sound alerts Off, music keeps playing through Kick off; sound comes back on the next tap after a call or the lock screen.
   - Send a backup through Viber and WhatsApp and Restore it on the other phone, before telling the coach to use Backup (both apps treat `_text_` as italics; if it breaks, switch to base32 under a new `ROTA2:` prefix).
   - Android: the hardware Back button (closes boxes, then Match, then leaves), Install, Share.
   These were only checked in desktop Chrome and a simulated browser.
2. **Unit-test `sw.js`** in Node's `vm` with fake `caches`, `fetch` and `clients` (the update path is only checked by hand / with Playwright today).
3. **Automate the update flow in `tests/phone.mjs`:** serve a copy (not the repository), edit it, reload, expect "New version ready", tap Reload, see the new version; then the same with a new `ASSETS_HASH` (a new worker). About 30 lines.
4. **Time limit on the worker's background page check** (`pageSWR` in `sw.js`, `AbortController`, about 10 s): on one bar of signal the fetch event can stay alive for minutes, which holds up a new worker.
5. **Beeps with the iPhone locked (experiment, needs a real iPhone):** schedule the coming change beeps on the audio clock at Kick off with the `"playback"` audio session and see whether they still play when the phone is locked.
6. **Landscape:** at 568 × 320 the "Change now" card starts on screen but Done needs a short scroll (the header takes ~90 px). A compact header for short screens would help if the coach holds the phone sideways.

## Hosting and installing

- Address: **https://simosley.github.io/rotation-fantasy/** (GitHub Pages, `main` branch, root folder). Never change it: saved data belongs to the address.
- **iPhone:** open the link in Safari → Share → Add to Home Screen → **open the installed app once with signal** (it has its own storage and offline copy) → set up the squad there, or use Back up squad in Safari and Restore in the app → test in airplane mode from the home-screen icon.
- **Android:** open in Chrome → Install (button on the Match tab, or ⋮ → Add to Home screen) → open once with signal → airplane-mode test.
- After each update, open the app once with signal: the next start shows "New version ready · Reload". Releasing: bump `APP_VERSION`; if icons, fonts or the manifest changed, put the `ASSETS_HASH` that `npm test` prints into `sw.js`.

## How it was tested

- `npm test` runs `tests/check.mjs`: 12 planner scenarios (6–11 outfield players, units mode, second-half keeper, must-start players, live injury and late arrival) that check every team rule, plus the phone-app checks: offline file list and `ASSETS_HASH`, manifest and icon sizes, no other websites, no `alert/confirm/prompt`, old saved data, change alerts with a fake clock and a fake AudioContext (warning, 3 beeps, repeats, no repeat in a shift's last 40 s, Done, locked sound, Test sound, other tabs, half-time and full-time beeps, half-time changes not raised again, re-plans in the first minute of the match, of the second half and after Done, with the results card and group-chat text, clock moved back, sound off, hidden page, a missed half-time beep played on a tap), resume, pausing, old matches (at load, restarted, kept in memory), the update banner (fake service worker), screen wake lock (fake), the back button (also after a reload and with the picker open), Backup/Restore (names escaped, empty and long names, keepers, size limits, a long message), settings kept across reloads, a player removed mid-match, the install hint, copy fallback, Share, "Working…" and a planner error. 29 deliberate breaks of `index.html` (the 15 the 01-04 review found unnoticed, the first-minute re-plan, the missed half-time beep, history after a reload, the finished-match question, "2 players", and 9 more) each make it fail.
- `npm run check:phone` runs `tests/phone.mjs` in headless Chrome at 320 × 568, 320/375/412 px, 375 px in dark mode and 568 × 320 landscape (Match, Squad, Restore box, Live, Change now, banner, 150% text): no sideways scrolling, 44-px tap targets (summaries included), 16-px inputs, Done on screen without scrolling in portrait, no console errors, service worker scope `/rotation-fantasy/`, no requests to other websites. Screenshots in `tests/screens/`.
- December 2026, desktop Chrome via Playwright at `http://localhost:8099/rotation-fantasy/`: service worker installs with the right scope; offline reload works (fonts, Make lineups); manifest has no errors and Chrome reports it installable; an edit to `index.html` shows "New version ready", Reload shows it, no banner while the clock runs; a changed cached file installs a new worker that one Reload tap activates.
- Earlier simulations in Node with jsdom: generate plans for 6–13 outfield players, many runs each, measuring minutes per group, longest wait, changes per switch, two-defender changes, short spells and position moves.
- Phone emulation in Playwright (Chromium) for layout, tap sizes and speed.
- The claude.ai viewer check for pop-ups, copying, storage and screen-awake.

## Sources

- FIFA Futsal Fitness Manual: https://www.fifatrainingcentre.com/media/native/community-area-document/resources/futsal/FIFA_Futsal_Fitness_Manual_EN.pdf
- Player rotations in professional futsal (J Hum Kinet): https://jhk.termedia.pl/The-Effects-of-Players-Rotations-on-High-Intensity-Activities-nin-Professional-Futsal,169522,0,2.html
- Futsal rotation case study: https://pmc.ncbi.nlm.nih.gov/articles/PMC7767871
- Recovery duration in small-sided games: https://pmc.ncbi.nlm.nih.gov/articles/PMC10875699/
- Screen Wake Lock support: https://caniuse.com/wake-lock
- Wake Lock in home-screen apps (iOS 18.4): https://bugs.webkit.org/show_bug.cgi?id=254545
- Vibration API support: https://caniuse.com/vibration
- Safari 7-day storage cap: https://webkit.org/?p=10218
- PWA on iOS notes: https://firt.dev/notes/pwa-ios/
- Chrome install criteria: https://developer.chrome.com/blog/update-install-criteria
