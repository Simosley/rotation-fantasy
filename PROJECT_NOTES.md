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
- **Live tab:** match clock (Kick off / Pause / ±1'), auto-pause at half-time and full time, next-change card with countdown, current five on a pitch, bench with "on at" times, minutes so far, Injury / leaving and Late arrival (re-plans the rest of the match from the current minute, from the five really on the pitch; a late arrival is also marked here, so they are on the Pay tab), screen kept awake while running and through half-time.
- **Change alerts (work on iPhone):** beeps through Web Audio (unlocked by Kick off or any tap): three beeps when a change is due, repeated every 30 s until **Done** (3 repeats at most, none in a shift's last 40 s), one short beep 30 s before, two long beeps at half-time and full time (if they couldn't play, a tap within a minute plays them). The "Change now" card flashes and stays until Done (a newer change replaces it; never after full time); an injury re-plan shows its replacement as "Change now", also in the first minute of the match or of a shift. Vibration on Android. On iOS 17+ the beeps play with the silent switch on (only during a match, and only with Sound alerts On).
- **Live status row** (under the change card, so Done stays on screen on small phones): Sound on/off, Test sound, and whether the screen is being kept awake ("This phone may lock its screen… Set Auto-Lock to Never").
- **Works from any tab:** clock, half-time pause and alerts keep running on Match/Squad; a header banner shows "Change now · Open Live", "Half-time · See changes", or the clock and next change.
- **Resume mid-match:** reopening the app during a match opens Live at the right time (a reload adds no Back steps); a match left for more than 3 hours is settled quietly, also when the app was kept in memory.
- **Settings:** also Sound alerts On/Off (never marks the plan out of date) with Test sound, and the app version.
- **Locked-screen sound test (an experiment, Match settings → "Sound with the screen locked (test)"):** three ways to play beeps with the phone locked: **A** every beep scheduled on the audio clock at the tap, **B** one audio track with the beeps in it, **C** a silent looping track while the page's own step plays each beep. A short beep at once, then round 1 (one triple beep), round 2 (two), round 3 (three) at 20/40/60 s (1 minute) or 1:00/3:00/5:30 (6 minutes). The page says when the rounds come and when to unlock. One result line per test (screen-off seconds, longest timer gap, what the audio clock or track did, events, the browser and its version, the OS version where the browser reports it, app version), Copy results (the lines, the browser's own description, and a last line to fill in: rounds heard and the phone's iOS or Android version), and what to run next. Not during a match; the match alerts don't use it.
- **Pay tab (spec 03, version 2026.12.3):** splits the pitch cost (default €50, the cost box keeps its value between matches) among everyone marked here on Match, keepers included, rounded **up** to the next 50 cents ("€4.50 each", "12 people · €50.00 match", what is still to collect for the pitch or how much it is over). One tap on a row marks a payment; a paid row asks before unmarking. **Not paying today** ("Change who pays") leaves someone out of the split without touching attendance or the lineups. The share is fixed at the first payment (the announced price): when the headcount or cost changes, a box offers the new share ("With 11 people it would be €5.00 each · Use €5.00"); after Use, rows show "owes €0.50" / "€0.50 back" and a tap offers "Paid the extra €0.50", "Not paid at all" or Cancel. Payments of people no longer on the list stay under "Paid, not on the list" (counted in the money, not in the split; tap to remove). The sheet belongs to its day: from the next day it keeps its own list ("Sheet from Wed 9 Dec"), late payments can still be marked, **Clear marks** starts a new sheet. Copy for group chat / Share ("Pitch money · Wed 9 Dec", who hasn't paid first). Payment marks live in the phone's storage like the squad (Safari may clear it after 7 days without a visit; the copied chat text is the lasting record); they are not in the backup line. A guest who plays is added in Squad → Add player.
- **Squad tab:** edit names, numbers, main and extra positions, priority (More / Normal / Less), add/remove players, reset to default, **Back up squad** / **Restore from backup** (the preview says if a player was left out or changed).
- **Phone app:** install hint on Match (iPhone: Safari → Share → Add to Home Screen; Android Chrome: Install button), offline, "New version ready · Reload" banner after an update (never during a match, half-time included; "Updating…" after the tap; one tap is enough also on a weak signal once the phone runs 2026.12.2, see To do 2), Share button for the plan, Android Back button (closes boxes, then goes to Match, then leaves), "Working…" while planning, 44-px tap targets, 16-px inputs, smaller header on phones, long names wrap in pitch tokens.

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
- Spec 02 (December 2026, version 2026.12.2):
  - On one bar of signal the Reload tap could leave the coach on the old page with the banner still there (the worker's background page check hung for minutes and held up the new worker; the 3-s fallback reload started a second one) → the check gives up after 10 s (`PAGE_CHECK_MS`), the tap first tells the old worker to drop its checks (`"dropChecks"`), the fallback reload waits 12 s, the banner says "Updating…". Measured in headless Chrome with the server holding the page: one tap, new worker and reload 1.1–1.3 s after the tap; 11 s with the worker's limit alone.
  - A new worker already installing when the page registered got no banner → watched too.
  - `sw.js` had no automated test → `tests/sw.mjs` (15 scenarios, fake caches/fetch/clients/timers in Node's `vm`), part of `npm test`.
  - The update flow was only checked by hand → `tests/phone.mjs` runs it on a temp copy (page update, no banner during a match, new worker with a new cache, new worker in the same cache, hung check with and without `"dropChecks"`, offline).
  - Whether sound can play with the phone locked was unknown → the locked-screen test in Match settings (to be run on the phones, To do 2).
- Spec 03 (December 2026, version 2026.12.3): the Pay tab (see Features). Live → Late arrival left the player unmarked on Match, so he would never be on the Pay tab and the others would overpay → `replan()` marks a late arrival here (no out-of-date notice: the plan already has him). `ask()` takes an optional third button. Tabs in one `TABS` list; tab padding reduced so four tabs fit one row at 320 px.
- Code review 02-04 (December 2026, still 2026.12.2):
  - The lock-test line showed "iOS 18.6" for every iPhone in Safari (iOS 26 reports a fixed version) and "Android 10" for every Android phone → the line shows the browser and its version ("Safari 26.1", "Chrome 143") and the OS version only where it is real; Copy results adds the browser's own description and a last line to fill in: rounds heard and the iOS/Android version.
  - Test A: a late beep could play with the screen off when the audio clock stopped while the page's step kept running → the clock is compared on every step and cut within about 1.5 s.
  - A Reload tap followed by Kick off left the 12-s fallback timer running: after a stray +1' and Reset clock the page reloaded by itself → the timer is cancelled when the reload is skipped.
  - The page didn't say when the rounds come or when to unlock; "Ends at 1:05" read like a time of day; "Not during a match" offered no way out; nothing about the silent switch → all said on the page.
  - "audio clock ran 105 of 65 s" when the end was found late → capped; "round 3 skipped" also when part of it played → "part of round 3"; "audio running 0 s" in every Chrome line → left out; Test sound's give-back could land while Test A was starting → ignored then.
  - 9 tests that didn't notice a break (heartbeat, events saved at once, both return checks, B's rounds and pitch, Kick off's session, two hung page checks, no reload into a match) → added.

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
   - Pay tab (2026.12.3): the cost box opens the decimal keypad (iPhone and Android) and accepts "47,5" and "47.50"; typing a cost and then tapping a row marks the row (iPhone's decimal keypad has no Enter key, so the tap is what leaves the box); the "✓" on paid rows (drawn by the phone's own font); the three-button box at 320 px; Copy for group chat into Viber/WhatsApp (the € sign and the Cyrillic names come through).
   These were only checked in desktop Chrome and a simulated browser.
2. **Run the locked-screen test** (A, B, C, 1 minute) on the iPhone in Safari and as the home-screen app, and on Android, with Sound alerts On and the silent switch on; update iOS first (26.2 or later if on iOS 26); a method that passes gets a 6-minute run; send the copied lines with the rounds heard. See "How to read the locked-screen test". The results decide spec 04 (real alerts with the phone locked).
   Update the phones to 2026.12.2 on good signal: the worker they run now (2026.12.1) has no time limit and ignores `"dropChecks"`, so this update on a hung connection still needs the signal back (and one more tap). The weak-signal check (one Reload tap, "Updating…", then the new version) needs the release after 2026.12.2.
3. **Landscape:** at 568 × 320 the "Change now" card starts on screen but Done needs a short scroll (the header takes ~90 px). A compact header for short screens would help if the coach holds the phone sideways.
4. **Planner: Units mode with 9 outfield players sometimes plans 3 changes at once or a 15-minute wait** (about 1 plan in 130–200; seen as "units, 9 outfield: 3 changes at 15' (max 2)" and "Цецо waits 15' on the bench (limit 11')"; the old page does it too, review 02-04 G9). A normal `npm test` fails by chance about once in 40–60 runs: rerun it; fix the planner (or make the check say which plan broke) in its own change.
5. **Later (review 02-04), for the locked-screen test:**
   - An end signal in all three tests: two long beeps (`half`) at 65 s / 5:35, so the coach knows when to unlock without a watch (changes the pinned schedule and the WAV) (I2).
   - Test C2: C with a track that isn't fully silent (for example 40 Hz at −60 dB), only if C passes 1 minute and skips round 3 in the 6-minute run on Android (I3).
   - A run number since the page loaded, in the record: a second A in the same session may pass only because B or C already played media (I4; the docs part is in "How to read").
   - Measure Test B's lag from its first `playing` event, not from the tap, if a phone shows a start-up delay over 2 s (I5).
   - An update step in `tests/phone.mjs`: Reload tap, then Kick off, no reload (I6; the jsdom test "update: no reload into a match" covers it for now).
   - Test C's silent loop keeps playing (and keeps the "playback" session) on a phone that freezes the page but not the track, until the app is opened again; accepted for the experiment (G8). If spec 04 builds on C, the track must stop by itself (for example a track as long as the test instead of a loop).
6. **Later ideas for spec 04, depending on the results:** Test A2, the audio clock plus a constant tone too quiet to hear (only if A fails and C passes: it would tell whether a silent context is what gets stopped); no-op Media Session handlers for pause and seek during the match (so a touch on the lock-screen player can't stop the alerts), recording whether they were called.

7. **Later ideas for the Pay tab (spec 03, section 10):** payment history across matches and who still owes from an earlier sheet; payment methods (cash / Revolut); different shares per person; the money in the backup line; judging an old sheet by hours instead of midnight (a sheet freezes at local midnight, also when collecting goes on after a late match; late payments can still be marked).

"spec 03" in the files under `specs/02-…` means the locked-alerts work, now spec 04.

## How to read the locked-screen test

Each run leaves one line (Match settings → "Sound with the screen locked (test)", Copy results). The copied text ends with the browser's own description and a line the coach fills in: the rounds heard with the screen off (for example "A 1,2,3 · B 1 · C none") and the phone's iOS or Android version.
- The OS in the line is not the real one on iOS 26+ in Safari (it reports a fixed 18.6) or on Android Chrome (a fixed "Android 10"): the line then says only "iOS" or "Android" and shows the browser's version ("Safari 26.1" goes with iOS 26.1). Use the version the coach typed. The home-screen app's line says "home-screen app" (its description may carry no version at all).
- To repeat a test, close and reopen the app first: after B or C the page has already played media, so a second A in the same session may pass for that reason and not on its own.
- "screen not turned off" → the run says nothing about the lock; run it again.
- "audio clock ran N of N s" and no round heard (A) → the clock ran but the phone muted the output.
- Test C's silent track loops: on a phone that freezes the page but not the track it keeps playing (music stays paused, a player stays on the lock screen) until the app is opened again; expected for this test, not a fault.
- Rounds heard with the screen off and nothing "stopped" or "skipped" in the line → that method works with the phone locked (for that length). A method that passes 1 minute gets a 6-minute run before spec 04 relies on it (real alerts are 5–8 minutes apart; Chrome's background limits change at 5 minutes).
- "audio clock stopped for N s, the rest cut" (A) → the phone froze Web Audio at the lock; the beeps that would have played late were cut.
- "track at 2 s, paused" or "track stopped for N s" (B), or a "pause" event → the phone paused the track (or a touch on the lock-screen player did).
- "the page was closed or reloaded about N s into the test" → the phone dropped the app while locked.
- "round N skipped, N s late" (C) → the track played but the page's own step was frozen while locked (C plays no beep more than 2 s late). "part of round N skipped" → the first triple(s) of that round played, a later one was late.
- "longest timer gap" → how long the page's 500-ms step was stopped. "screen off a–b s" → the seconds from the first lock to the last unlock (not the same as "asleep": timers may run while the screen is off).
- No start beep → the run says nothing about the lock (volume, silent switch on an old iOS, or sound blocked); run it again.
- iOS 26.0–26.1 home-screen apps had audio bugs that give a false "doesn't work": update first. On iPhone, A may well pass (since iOS 17.5 an audio context with the "playback" session can keep running in the background and shows a lock-screen player).
- If C fails only on Android: a fully silent track may not count as "audible" for Chrome's background rules; try a near-silent track in spec 04.

## Hosting and installing

- Address: **https://simosley.github.io/rotation-fantasy/** (GitHub Pages, `main` branch, root folder). Never change it: saved data belongs to the address.
- **iPhone:** open the link in Safari → Share → Add to Home Screen → **open the installed app once with signal** (it has its own storage and offline copy) → set up the squad there, or use Back up squad in Safari and Restore in the app → test in airplane mode from the home-screen icon.
- **Android:** open in Chrome → Install (button on the Match tab, or ⋮ → Add to Home screen) → open once with signal → airplane-mode test.
- After each update, open the app once with signal: the next start shows "New version ready · Reload". One tap is enough (it shows "Updating…"); on a weak signal that holds only from 2026.12.2 on (a phone on an older version should update to 2026.12.2 on good signal); on a very slow connection (under about 31 kbit/s) a changed page can't arrive within the worker's 10-s limit and comes on a better connection. Releasing: bump `APP_VERSION`; if icons, fonts or the manifest changed, put the `ASSETS_HASH` that `npm test` prints into `sw.js`.

## How it was tested

- `npm test` runs `tests/check.mjs`: 12 planner scenarios (6–11 outfield players, units mode, second-half keeper, must-start players, live injury and late arrival) that check every team rule, plus the phone-app checks: offline file list and `ASSETS_HASH`, manifest and icon sizes, no other websites, no `alert/confirm/prompt`, old saved data, change alerts with a fake clock and a fake AudioContext (warning, 3 beeps, repeats, no repeat in a shift's last 40 s, Done, locked sound, Test sound, other tabs, half-time and full-time beeps, half-time changes not raised again, re-plans in the first minute of the match, of the second half and after Done, with the results card and group-chat text, clock moved back, sound off, hidden page, a missed half-time beep played on a tap), resume, pausing, old matches (at load, restarted, kept in memory), the update banner (fake service worker), screen wake lock (fake), the back button (also after a reload and with the picker open), Backup/Restore (names escaped, empty and long names, keepers, size limits, a long message), settings kept across reloads, a player removed mid-match, the install hint, copy fallback, Share, "Working…" and a planner error. 29 deliberate breaks of `index.html` (the 15 the 01-04 review found unnoticed, the first-minute re-plan, the missed half-time beep, history after a reload, the finished-match question, "2 players", and 9 more) each make it fail.
- `npm test` also runs `tests/sw.mjs` (spec 02): `sw.js` in Node's `vm` with fake caches, fetch, clients and timers, 16 scenarios (install with `cache:"reload"`, activate deletes only other `rota-` caches, messages, which addresses are the page, the stored page first and its background check, one message per window after an update, a check that fails, hangs, or hangs in the body with and without the abort reaching it, `"dropChecks"` with one and with two checks running, the first open without a limit, offline 503, other files). 14 deliberate breaks of `sw.js` each make it fail. `check.mjs` gained the Reload tap ("Updating…", `"dropChecks"` then `"skipWaiting"`, a second tap does nothing, an installing worker), `beep()` pinned (times, pitches, gains, wiring), and the locked-screen test (schedule and pitches of A for 1 and 6 minutes, the session, Stop, the late-clock cut, screen-off seconds, the end while hidden, B's WAV header and samples, a paused track, play() refused, C's silent track, live beeps and skipped late rounds, the guards, a record left running at load); 8 deliberate breaks of `index.html` each make it fail. After code review 02-04 it also checks: no reload into a match after a Reload tap and the 12-s fallback cancelled; B's rounds 2 and 3 and the tones' pitch; the session never given back between a test and Kick off, nor while Test A is starting; the heartbeat and track events saved as they happen; late sound cut while hidden (A on every step, B on return and after a step gap); "ran 65 of 65 s" when the end is found late; "part of round N"; the browser and OS in the line for Safari on iOS 26 and Chrome on Android, the copied text and the next step; 21 more deliberate breaks of `index.html` each make it fail (list in `02-04-code-review.md`, section 6 "Decisions and fixes").
- Spec 03 (Pay tab) added to `check.mjs` (16 scenarios named "pay: …"): `shareCents` (16 values and every cent 0–200.00 × 1–31 people), `parseEur`, `fmtEur`, `costText`, `dayOf`/`dayText` (local dates, also at 00:30, with the check's time zone set to Europe/Sofia); the tab (rows in squad order with `aria-pressed`, a mark saved and kept after a reload, unmark asks, the plan never marked out of date); the announced price (price box, Use, "owes"/"back", the three-button box's three answers, a cost change); Not paying today; "Paid, not on the list" (unticked, removed from the squad); the cost box (`input`/`change`, focus kept, rows not rebuilt on `change`, bad amounts, cost 0); the sheet's day (frozen the next day, late payments, Clear marks, the last record removed, `visibilitychange`); Late arrival marks the player here; the group-chat text (exact), Copy, Share, the copy-by-hand box; history (Back, Match tab, bounded entries, reloads, a box open, a reload during a match); damaged saved data; the banner on Pay; escaped names; backup/Restore/Reset leave the sheet alone; `ask()` with two and three buttons; a random sequence of 300 steps checking `inHere + owed − back = due` after each. 19 named deliberate breaks of `index.html` each make it fail (list in `specs/03-pay-tab/03-03-implementation-notes.md`). `phone.mjs` reaches Pay by taps at every size (three marked, one unticked, Use, two rows owe), checks the four tabs on one row, no row text cut off, the three-button box, a cost typed then a row tapped straight away, Pay with the clock banner and at 150% text.
- `npm run check:phone` runs `tests/phone.mjs` in headless Chrome at 320 × 568, 320/375/412 px, 375 px in dark mode and 568 × 320 landscape (Match, the locked-screen test idle / running / with a result, Squad, Restore box, Live, Change now, banner, 150% text): no sideways scrolling, 44-px tap targets (summaries included), 16-px inputs, Done on screen without scrolling in portrait, no console errors, service worker scope `/rotation-fantasy/`, no requests to other websites. Screenshots in `tests/screens/`. Then the update part on a temp copy of the app (never the repository): page update with one tap, no banner during a match (Live and Match), banner after Reset clock, a new worker with a new cache, a new worker in the same cache, one tap while the old worker's page check hangs (about 1 s with `"dropChecks"`, about 11 s with the 10-s limit alone), offline after the update; 5 deliberate breaks each make it fail (`APP_DIR=`).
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
