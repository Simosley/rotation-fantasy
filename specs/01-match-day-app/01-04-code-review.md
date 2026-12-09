# 01-04 Code review of the match-day phone app

**Reviewed:** the uncommitted working tree against `01-01-spec.md`, `01-02-implementation-spec.md`, `01-03-review.md`, `CLAUDE.md` and `PROJECT_NOTES.md`. Previous version: `git show HEAD:index.html`.
**Date:** 2026-12-09

**How it was checked**
- Read `index.html` (2,060 lines), `sw.js`, `manifest.webmanifest`, `tests/check.mjs`, `tests/phone.mjs`, `tools/make-icons.py` in full; compared the planner section with `HEAD`.
- `npm test`: passes (3 runs; 11 outfield = 206 ms). `RUNS=10 npm test`: passes (195 ms). `npm run check:phone`: no offenders at 320/375/412 px.
- About 20 extra timelines in jsdom (fake clock, fake `AudioContext`, `document.hidden` switchable) from a scratch folder outside the repository.
- Real headless Chrome against a scratch copy served under `/rotation-fantasy/`: dark mode, 320 × 568, landscape, offline reload, the update flow (page-only change and a new `sw.js`), history after reloads, taps on the banner.
- 25 deliberate breaks of `index.html` (scratch copies, run through `PAGE=… node tests/check.mjs`) to see what the tests notice.
- Nothing in the repository was changed except this file. `playwright-core` was installed with `--no-save` (`package.json` and the lock file are unchanged).

Not checked: anything on a real iPhone or Android phone (sound, silent switch, wake lock, install, share sheet, the hardware Back button).

## 1. Summary

**Verdict: ship after fixes.** No blocker. The offline copy, the update flow, alerts, resume, Backup/Restore and the back button all work as specified in the checks above, and the planner is untouched (only the "not enough players" message was moved into `poolError()`).

Fix before the first match: **G1** (an injury in the first minute of a shift gets no "Change now" card, or one that is wrong for the players really on the pitch; a nine-line fix was prototyped and passes `npm test`) and the cheap ones **G2–G6**. The rest can follow. 15 of the 25 deliberate breaks were not noticed by `tests/check.mjs` (G14), so the paths they cover rest on this review, not on the tests. The four iPhone checks in To do 1 are still open and decide whether the headline feature works at all.

Counts: 0 blockers, 1 major, 14 minor gaps; 8 improvements.

## 2. Gaps

### Major

**G1. An injury in the first minute of a shift: no "Change now" at kick-off and at the start of the second half, and a wrong card after Done** (major; `index.html:1859`, `1878`, `1890`, `1896`, `1542`)
- What's wrong: `B = Math.max(tMin, cur.start)`, so in the first minute of a shift the whole shift is re-planned from the **previous** shift's five (`prev`), and the card compares against that five. Three cases, all measured:
  1. **0:30, first shift.** `B = 0`, `dueChange()` returns −1 for `idx <= 0`. Result: card "Next change at 5'", 0 beeps. Only the 2.2 s toast says a replacement is needed; it doesn't say who.
  2. **25:30, first minute of the second half.** `dueChange()` returns −1 for a half start, so again no card and no beep. Worse, the switch is treated as half-time (free changes) and the first-half five must be included: of the 4 players still on the pitch only 2 were kept, and the new "current five" had 3 players who are not on the pitch. The pitch drawing is then wrong for the coach with no change lines to explain it.
  3. **10:40 after Done at 10:05** (To do 4 in `PROJECT_NOTES.md`). 8 runs of 8: the card told the coach to bring on a player who is already on, and one player really on the pitch was missing from the new five. The beeps and the flashing card now point at this wrong instruction.
- Spec: F5 "An injury re-plan always shows its replacement as Change now". Cases 1 and 2 break it. Case 3 is older behaviour, but it is one injury in five with 5-minute shifts, and the app now knows the change was made (Done).
- Fix (prototyped on a scratch copy; `npm test` passes, and all three cases give "Change now" with exactly one "bring on" line, the other four kept, one round of beeps):
  1. `diffShift()`: `const prevOn = r.shifts[idx].prevOn || r.shifts[idx-1].on`, and `ht: !r.shifts[idx].prevOn && …`.
  2. `changeLines()`: `const g1 = gkFor(r, r.shifts[idx].half), g0 = r.shifts[idx].prevOn ? g1 : gkFor(r, r.shifts[idx-1].half);`
  3. `isHalfStart`: add `&& !r.shifts[i].prevOn`.
  4. `dueChange()`: `if((idx <= 0 && !r.shifts[idx].prevOn) || isHalfStart(r, idx)) return -1;`
  5. `replan()`, after `prev` is set: `const made = onPitch && B === cur.start && el > cur.start*60 && dueChange(r, el, liveState()) !== idx; const from = made ? cur : prev;` Use `from` for `prevOn`, `prevHalf` and `mustInclude` (`(from || cur).on…`), and after `generateCore`: `if(made) core.shifts[0].prevOn = cur.on;`
  - Add three tests: injury at 0:30, at half + 30 s, and extend "re-plan at a shift's start" to check that the four others stay and the card has one ⬆ line. Then remove To do 4.

### Minor

**G2. A half-time or full-time beep that couldn't play is never unlocked by a tap** (minor; `index.html:1612`, `1698–1707`, `2033`)
- What's wrong: `onGesture()` returns unless `lv.running`, and the automatic pause has just set `running = false`. `visibilitychange` also resumes audio only while running.
- Timeline (measured): reload at 24:40 without touching the screen, clock pauses at 25:00, `htBeeped` stays false; the coach taps the page: no `AudioContext` is created, no beep; after 60 s it is given up. Same after unlocking the phone across half-time or full time.
- Spec: F5 "it plays on the next tap instead of being lost"; criterion "no beep is silently lost".
- Fix: one helper `pauseBeepPending(lv)` (not running, `pausedAt` under 60 s old, the matching `htBeeped`/`ftBeeped` still false). `onGesture()` and the `visibilitychange` handler go on when `lv.running || pauseBeepPending(lv)`. Test: seed a running match 20 s before half-time, advance, click the body, expect two 2000 Hz beeps.

**G3. The status row pushes "Change now" and Done off the screen on small phones** (minor; `index.html:442–447`)
- Measured at 320 × 568 with a three-line change: header 118 px, status row 121 px (two buttons, screen line, iPhone hint), Done button top at 567 px, so it is entirely below the fold. At 375 × 667 Done ends at 643 px: visible in the installed app, hidden behind Safari's toolbar in a tab. In landscape (568 × 320) the card doesn't show at all.
- Spec: the wireframe in F5 has the card directly under the clock; goal 5 "comfortable one-handed on a small phone".
- Fix: move `#lvStatus` below `#lvNext` (or below the pitch), and hide the `.sound-hint` line while the clock runs. Add 320 × 568 to `tests/phone.mjs` with a check that `#lvDone` is inside the viewport.

**G4. "Match settings" is a 32-px tap target** (minor; `index.html:97`, `tests/phone.mjs:69`)
- Measured 258 × 32 at 320 px. The phone check only measures `button, select, input, textarea, [role=tab]`, so it didn't report it.
- Fix: `details.panel summary{min-height:44px}`; add `summary` to the selector in `phone.mjs`.

**G5. Every reload on Live or Squad adds a dead Back step** (minor; `index.html:2050–2051`)
- What's wrong: a reload keeps the session history. Init then replaces the current entry (already the Live entry) with Match and pushes Live again.
- Measured in Chrome: kick off, reload 3 times, then Back: Live → Match → Match → Match → Match → out. `history.length` went from 2 to 6. The "New version ready · Reload" tap is one of these reloads.
- Fix: read `history.state` first. If it already has a `tab` other than `"match"` (this is a reload on one of our entries), only `replaceState({tab: midMatch ? "live" : state.tab})` and show that tab; otherwise do what the code does now. Test: in jsdom seed `history.pushState({tab:"live"},"")` in `beforeParse` and check `history.length` doesn't grow.

**G6. A finished match makes next week's "Make lineups" ask about "a live match in progress"** (minor; `index.html:1300`, `1451`)
- Measured: full time, 7 days later, tap Make lineups → "A live match is in progress. Make a new plan anyway? The match clock will be reset." The Restore confirmation adds "A match is in progress…" the same way. The question was in the old version too, but the code now knows when a match is over (`elapsed >= end`) or settled (`ackAt === 9999`).
- Fix: one helper `inMatch()` = running, or `0 < elapsed < matchLen*60` and `ackAt !== 9999`; use it in `runGenerate()`, in `#tbOk` and for `midMatch` at init.

**G7. The service worker answers every page request inside the folder with the app** (minor; `sw.js:22`)
- Measured: `…/rotation-fantasy/fonts/OFL.txt` opened in the address bar returns the app (200, `text/html`), and so does `…/rotation-fantasy/does-not-exist/` (where the app's relative paths then break). The licence file can't be read in the browser once the worker is active.
- Fix: `const root = new URL("./", location).pathname; const isPage = url.pathname === root || url.pathname === root + "index.html";` and let other navigations fall through to the cache-then-network branch.

**G8. The Injury picker throws for a player who is no longer in the squad, and the re-plan drops such players without saying so** (minor; `index.html:1927`, `1876`)
- Measured: remove an on-pitch player in the Squad tab mid-match (or Restore a squad with other ids), open Injury, tap them: `TypeError: Cannot read properties of undefined (reading 'name')`, nothing happens on screen. Injuring someone else then re-plans without the removed players. The removal case is old; Restore mid-match is a new way to reach it.
- Fix: in the picker handler and in `replan()` use `byId(id) || r.players.find(p => p.id === id)` (the snapshot has name, number, position and priority; add `alt: []` when falling back).

**G9. Restore freezes on a long paste** (minor; `index.html:1396–1400`)
- What's wrong: every word after the code that looks like base64 is a "piece", and the loop decodes the longest run first, dropping one piece per try. Measured in jsdom: code + 2,000 words 0.4 s, 8,000 words (50 KB) 5.5 s, 14,000 words (86 KB) 16.6 s. It runs on every `input` event and again on Restore.
- Fix: try the shortest run first (`k = 1, 2, …`): a cut-off code can never be valid JSON, so the first success is the whole code. Stop after 50 pieces.

**G10. Restore drops players silently** (minor; `index.html:1408–1412`)
- Measured: clear one player's name in the editor, type 1234 as a number for another, Back up, Restore: the preview says "12 players", the squad had 13, and the number comes back empty. Nothing says a player was left out.
- Fix: keep a player with an empty name as "Player" (cut long names to 40 instead of dropping), and when anything was dropped say it in the preview: "12 players (1 left out: no name)".

**G11. `audioUnlock()` never gives up on a `resume()` that stays pending** (minor; `index.html:1566–1569`; needs an iPhone to confirm)
- What's wrong: the stuck context is closed and replaced only when `resume()` settles with the state not `"running"`. If the promise never settles (the case the test harness models with `audioPending`, and what WebKit 273511/276016 describe), every tap calls `resume()` on the same dead context for ever. 01-03 G1 item 5 asked for a new context "if the state is still not running after a tap".
- Fix: `Promise.race([c.resume(), new Promise(r => setTimeout(r, 800))])`, then the existing "not running → close and null" step.

**G12. A match is only settled as "old" when the page loads** (minor; `index.html:2044`)
- What's wrong: the 3-hour rule runs in init only. An iPhone home-screen app is often kept in memory for days; reopening it runs `liveStep()` through `visibilitychange`, which pauses at half-time or full time with a toast and tries the two long beeps.
- Fix: move the settle block into `settleOldMatch()` and call it at init and at the top of the `visibilitychange` handler.

**G13. Sound alerts Off still takes over the phone's audio** (minor; `index.html:1666`, `1934`, `1613`; needs an iPhone to confirm)
- What's wrong: Kick off and every first tap set the audio session to `"playback"` and start the silent unlock buffer whatever the Sound setting says. On iOS 17+ that pauses the coach's music or podcast although he asked for no sound.
- Fix: skip `audioMatchMode(true)` and `audioUnlock()` while `state.settings.sound === false`; do both in the `#lvSound` / `#setSound` handlers when sound is switched on while the clock runs.

**G14. The tests miss most of the new risky paths** (minor; `tests/check.mjs`)
- 25 deliberate breaks, one at a time. Caught (10): superseded change not acknowledged, Done not acknowledging, every round counted as delivered, 3-hour limit, resume opening Match, Restore without confirmation, Back not closing a dialog, flash never stopping, vibration dropped, warning 5 minutes early (caught only by accident, in "clock moved back").
- **Not caught (15):**

| Break | Why it matters |
|---|---|
| Rounds counted while the page is hidden | "no beep silently lost" after a locked screen; `document.hidden` is never true in the tests |
| No full-time beep (`check.mjs:460` checks the flag `ftBeeped`, not the sound) | half of a criterion |
| Half-time beep retried for ever (no 60-s limit) | a beep minutes late |
| Half-time changes raised again as "Change now" after "Start 2nd half" | wrong alert every match |
| A settled old match restarted keeps `ackAt = 9999` | no alerts for the whole match |
| Clock moved back doesn't re-arm the half-time beep | |
| Repeats allowed in the last 40 s of a shift | overlap with the next warning |
| `setRunning()` not setting `touchedAt` | a paused match settled as old on reload |
| Update banner shown while the clock runs | a CLAUDE.md rule; nothing in jsdom has a service worker |
| `goTab()` ignoring an open picker | history drifts |
| `normalizeSettings()` dropping `sound` | the four-edit rule in CLAUDE.md |
| Restore keeping a keeper id that isn't in the squad | |
| Restore accepting empty or very long names | |
| Restore without the 100,000-character limit | |
| Names written unescaped into the squad editor | the id check is tested, name escaping isn't |

- Also untested: the install hint (all three branches and dismiss), the Live status row and wake lock, history after a reload (G5), an injury in the first minute (G1), a tap after a missed half-time beep (G2), Restore during a match.
- Fix: add assertions for the first eight rows (each is 3–6 lines with the existing helpers; make `document.hidden` switchable in `openPage()`), a name such as `"><img src=x onerror=…>` in the Backup/Restore round trip with a check that no `img` appears in `#squadList` or `#attendance`, a fake `navigator.serviceWorker` that lets the test send `{type:"update-ready"}` (banner hidden while running, shown after full time), and a stubbed `navigator.wakeLock` for the status row.

**G15. Code that will confuse the next person** (minor)
- `index.html:1619`: `wakeFailed` is written in four places and never read. Remove it.
- `index.html:1686`: the comment says `liveStep()` never creates `state.live`, but `renderLive()` (`1764`) and `liveElapsed()` call `liveState()`, which does. Opening the Live tab creates it. Harmless; correct the comment or make `renderLive()` read `state.live || liveDefaults()`.
- `index.html:1666` and `1934`: `audioMatchMode(true)` is called twice on Kick off.
- `index.html:1746–1754`: the clock banner's text changes every second, so its button is rebuilt every second. 01-02 section 3.8 asked for the opposite. Measured in Chrome: a mouse click that spans a rebuild is lost (6 of 6); a touch tap is not (6 of 6 opened Live), so phones are fine. Put the time in its own `<span>` as the card does with `data-cd`.
- `index.html:1811`: the card's class is part of the rebuild key, so the Done button is replaced once when the flash stops. Set `className` on its own and key `innerHTML` on `html` only.
- `tests/check.mjs:334`: `const pages = []` is unused.

## 3. Improvements

| # | Improvement | Benefit | Cost | Recommendation |
|---|---|---|---|---|
| I1 | Hide "New version ready" for the whole match, not only while the clock runs (`index.html:1743`) | Measured: it appears the moment the coach taps Pause mid-match; by the same rule it shows on Live at half-time. A reload then loses the sound unlock until the next tap | One condition (the `inMatch()` helper from G6) | Do now |
| I2 | Keep the screen awake through half-time (`index.html:1691` releases the lock) | The phone doesn't lock during the break; "Start 2nd half" is one tap, and the half-time changes stay readable | Remove one `keepAwake(false)`; release at full time only | Do now |
| I3 | Give the worker's background page check a time limit (`sw.js:35`, `AbortController`, about 10 s) | On one bar of signal the fetch event otherwise stays alive for minutes, which is what CLAUDE.md warns holds up a new worker | 3 lines | Later |
| I4 | Add the update flow to `tests/phone.mjs`: edit a served copy, reload, banner, Reload, new version; then a new `ASSETS_HASH` | I ran exactly this by hand and it works; nothing automated covers `sw.js` (To do 2) | About 30 lines; the script must serve a copy, not the repository | Later |
| I5 | `tests/phone.mjs`: add 320 × 568, one dark-mode pass (`colorScheme:"dark"`), landscape, and `summary` in the selector | Would have reported G3 and G4; dark mode looked right in my screenshots but nothing guards it | Small | Do now with G3/G4 |
| I6 | Show a message when the planner throws (`runGenerate()` has `finally` but no `catch`) | Today the button just comes back and nothing explains why there are no lineups | `catch(e){ $("#error").textContent = "Couldn't make lineups. Try again." }` | Later |
| I7 | One on-device round trip of a backup through Viber and WhatsApp before relying on it | Both apps treat `_text_` as italics. The default squad's code has 1 underscore and 3 dashes and none in a position that would be read as formatting, so the risk is small but real for other squads | 2 minutes on a phone; if it fails, switch the alphabet to base32 under a new `ROTA2:` prefix | Do before telling the coach to use it |
| I8 | Replace the `swallowPop` counter with a check of the state the app expects after its own `history.back()` | Two tab taps in the same task leave Live showing with the history on Match (measured in Chrome), so Back leaves the app. A person can't tap that fast, so this is robustness only | Medium | Skip |

## 4. Spec coverage

Acceptance criteria of `01-01-spec.md`, then the extra ones of `01-02`.

| Criterion | Status | Note |
|---|---|---|
| Loads at the GitHub Pages address on iPhone Safari and Android Chrome | Can't verify without a device | Not deployed yet. Works under `/rotation-fantasy/` locally; all paths relative |
| Installed iPhone app opens in airplane mode | Can't verify without a device | |
| After one visit, works offline incl. lineups and clock | Done | Chrome offline: page, 4 fonts, manifest, icon, Make lineups |
| Opens instantly on very slow signal | Done by design | Stored copy first; not measured with a throttled network (see I3) |
| Update banner, Reload shows the new version, never while the clock runs | Done | Verified in Chrome for a page-only change and for a new `sw.js` (old cache removed). No automated test (G14); see I1 |
| Android Chrome offers Install; full-screen with the crest | Can't verify without a device | Manifest passes the static checks; `beforeinstallprompt` handled |
| iPhone "Add to Home Screen" shows the crest, opens full-screen | Can't verify without a device | 180-px opaque icon and meta tags present |
| No requests to other websites | Done | Static check and the Chrome run |
| Three beeps, flashing card, stays until Done, repeats every 30 s up to 3 | Done | jsdom; the sound itself needs a phone |
| One beep 30 s before; two long beeps at half-time and full time | Partial | Works when sound is unlocked; lost if it isn't at the pause (G2). Full-time sound not asserted (G14) |
| Sound off without marking the plan stale; Test sound on the first tap | Done | |
| After lock or reopen a due change beeps at once or on first tap; none lost | Partial | Change alerts: done. Half-time/full-time: G2 |
| An injury re-plan always shows its replacement as "Change now" (F5) | Partial | Not in the first minute of the match or of the second half; wrong five after Done (G1) |
| Live says when the screen can't be kept awake | Done in code | No test; needs a phone to see the real cases |
| Other tabs: half-time pause and "Change now · Open Live" banner | Done | |
| Reload mid-match opens Live at the right time | Done | Adds a dead Back step each time (G5) |
| Old match (3 h) settled quietly | Partial | At page load only (G12); "live match in progress" question remains (G6) |
| No iPhone zoom on inputs | Done | All 16 px, measured |
| Every button and chip at least 44 × 44 | Partial | Buttons and chips: yes. "Match settings" summary: 32 px (G4) |
| No sideways scroll at 320 px; wrap at 150% text | Done | |
| Long names wrap in pitch tokens | Done | Seen in the screenshots |
| "Working…" while lineups are made | Done | |
| Android Back moves between tabs and closes boxes first | Done in jsdom and Chrome | The hardware button and Chrome's skip rule for entries added without a tap can't be checked without a device |
| Share opens the share sheet | Done with a stub | Device needed |
| Back up → Restore gives the same squad and settings | Done | Except players with an empty name (G10) |
| Bad restore text: error, nothing changed | Done | Five bad inputs tested; long pastes are slow (G9) |
| "Copied" only when copying worked | Done | |
| `npm test` passes; Make lineups under ~300 ms | Done | 206 ms and 195 ms (median of 3 and 10) |
| Old saved data loads without loss | Done | |
| No `alert`, `confirm`, `prompt` | Done | |
| `npm run check:phone` reports no offenders | Done | It doesn't look at `summary`, dark mode or 568-px-high screens (I5) |
| `CLAUDE.md` and `PROJECT_NOTES.md` updated | Done | Accurate against the code; To do 4 should go once G1 is fixed |

Deviations from `01-02` that are sound: `openOverlays` as a named `Set` instead of a counter (handles the picker with a dialog on top); `copyOut()` shared by Copy and Backup; `notifyUpdate()` sending to the loading page and again after 1.5 s and 4 s, with `storedAt` to ignore late messages; `reloadForUpdate()` calling `reg.update()` first so one tap is enough; `wakeWanted` for a Pause while the request is pending; the try-longest-first parsing of wrapped codes (right idea, wrong order: G9); the extra "Keeping the screen on…" state.

## 5. Confirmed OK

- **Planner:** the section from "Shifts" to "Render: header" is identical to `HEAD` apart from `poolError()`. All 12 planner scenarios pass at 3 and 10 runs. `replan()` differs only in the `mustInclude` fallback (the first-minute crash fix) and the alert fields.
- **Alert bookkeeping:** 1 round + 3 repeats, 30 s apart; nothing counted while sound is locked, then one round on the first tap; nothing counted while the page is hidden, one round when it is visible again (measured); Done; a newer change superseding an older one; −1' not re-alerting; Sound Off counting rounds and still vibrating; never "Change now" at full time; a re-plan with a real split (`B > start`) alerting at once.
- **Clock:** ±1' across a change, across half-time and back from full time behave sensibly (walked through in the code); moving back before half-time in the second half pauses there again (as in the old version) and re-arms the beep.
- **Stale match:** opens Match, no banner, no beeps; Resume later sets `ackAt` to the current shift and the next change alerts (measured; not in the tests).
- **Tabs and Back:** history stays at 2 entries through any number of tab switches; a tab tap with the picker open closes it and lands on the tab; Back closes dialog, picker and text box and stays; a dialog over the text box shares one history entry; after a declined "live match" question the buttons come back enabled.
- **Service worker:** scope `/rotation-fantasy/`; only `rota-…` caches touched; first install shows no banner; a page-only update shows the banner one reload later and Reload gives the new version; a new `sw.js` waits, Reload activates it and the old cache is deleted; with the clock running the banner stays hidden; offline reload works with all four fonts.
- **Backup/Restore:** round trip with Cyrillic names, string and number shirt numbers, a code wrapped over lines or inside a chat message; ids restricted to `[A-Za-z0-9_-]`; settings go through `normalizeSettings()`; plan and running clock untouched.
- **Escaping:** every name and number from storage, Restore or the editor goes through `esc()` before `innerHTML` (attendance, keeper chips and options, starters, pitch tokens, results summary, change lines, events, table, bench, minutes, picker, the delete button's label); dialogs, toast and text box use `textContent`/`value`; ids are the only unescaped values and Restore validates them.
- **Migration:** old state without `sound`, `ui` and the new `live` fields loads with defaults; storage key unchanged.
- **Conventions:** no `alert/confirm/prompt`; the three new colour variables are in all three `:root` blocks; all paths relative; Sound has its four edits and its own listener; new `state.live` fields are in `liveDefaults()`; every text file is LF.
- **Layout:** no sideways scroll and no small buttons at 320/375/412 px; dark mode readable on the Change now card, the banner, the Restore box and the picker; the icons match the spec (maskable crest inside the safe zone, opaque apple-touch-icon).

## 6. Decisions (main session)

| Item | Decision |
|---|---|
| G1 re-plan in the first minute of a shift | Fix now (the `prevOn` approach from the review). Add tests for 0:30, 25:30 and 10:40-after-Done. |
| G2–G13 | Fix now, as suggested. |
| G14 test gaps | Fix now: add the assertions and stubs listed (switchable `document.hidden`, `navigator.serviceWorker`, `navigator.wakeLock`). Re-run the deliberate-break exercise; target: every listed break caught. |
| G15 confusing code | Fix now. |
| Existing bug: "Max changes at once: 2 players" turns into Auto after reload (old migration line `maxSw === 2 → "auto"`) | Fix now: only fill a missing `maxSw`. The GitHub Pages address has no data from the old version, so the old conversion isn't needed. Add a test. |
| I1 no update banner during the whole match | Do now. |
| I2 screen stays awake through half-time | Do now. |
| I5 phone check: 320×568, dark mode, landscape, `summary` | Do now (with G3/G4). |
| I3 time limit on the worker's page check | Later (To do). |
| I4 automate the update flow in `tests/phone.mjs` | Later (To do). |
| I6 message when the planner throws | Do now (cheap). |
| I7 send a backup through Viber/WhatsApp | Device check before telling the coach to use Backup (To do, with the iPhone checks). |
| I8 replace `swallowPop` | Skip. |
