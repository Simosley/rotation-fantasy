# 02-04 Code review of the update-check limit, the service-worker tests and the locked-screen sound test

**Reviewed:** the uncommitted working tree (`index.html`, `sw.js`, `tests/check.mjs`, `tests/sw.mjs`, `tests/phone.mjs`, `package.json`, `CLAUDE.md`, `PROJECT_NOTES.md`) against `02-01-spec.md` (revision 2), `02-02-review.md` and `02-03-implementation-notes.md`. Previous version: commit `51438e2`.
**Date:** 2026-12-10

**How it was checked**
- Read `sw.js`, `tests/sw.mjs`, `tests/phone.mjs` and the whole diff of `index.html` and `tests/check.mjs`, with the code around each change.
- `npm test`: passes (also `RUNS=150`; one chance failure of a planner rule in about 30 runs, see G9). `npm run check:phone`: no offenders; update part 41 s; one tap on a hung check 1.3 s with `"dropChecks"`, 11.2 s with the limit alone (the implementer's figures hold).
- Re-ran the implementer's 26 deliberate breaks from a scratch folder: 26 of 26 caught, same messages.
- 28 more deliberate breaks (6 of `sw.js`, 19 of `index.html`, 3 of the update flow): 15 caught, 13 not (G6, section 6).
- 13 extra timelines in jsdom, using the helpers of `tests/check.mjs` copied to a scratch harness (S1–S7 below are some of them).
- Real headless Chrome on temp copies: Test B's WAV decoded and played; the cost of the new 500-ms work; three update runs (e1: the first update from the released version with the server holding the page; e2: Reload tap, then Kick off; e3: Reload tap, +1', Reset clock).
- The suggested code fixes were applied to a scratch copy; `PAGE=<copy> node tests/check.mjs` passes with them.
- Platform claims were checked on the web (Sources). Each says how sure it is.
- Nothing in the repository was changed except this file. Scratch files: `C:\Users\Simos\AppData\Local\Temp\claude\s\077187071422\scratchpad\review02\`.

Not checked: anything on a real iPhone or Android phone. Audio was never heard (headless Chrome); Safari was not run.

## 1. Summary

**Verdict: safe to push; do G1 and G5 first if the coach is going to run the experiment from this version.** No blocker. Nothing in this change can disturb a match, the update flow works with one tap once a phone runs this worker, the WAV is correct, and the cost in battery and memory is not measurable.

The one major gap is in the experiment, not the app: the result line cannot say which iOS or Android version a run was on (G1), and that is the fact the record was meant to carry. The page text also doesn't tell the coach when the rounds come or when to unlock (G5). Both are a few lines and save a second round on the phones. G2, G4 and G7 are one-line fixes. G3 is wording in the docs. G6 lists nine small tests worth adding. G9 is an older planner fault that showed up while testing.

Counts: 0 blockers, 1 major, 8 minor gaps (one of them not from this change); 6 improvements.

## 2. Gaps

### Major

**G1. The result line can't tell which iOS or Android version the run was on** (major; `index.html:1770–1775`, `1929`, `1980`)
- Problem: `ltOS()` reads the version from the user agent. Safari on iOS 26 and later reports a fixed `iPhone OS 18_6` whatever the real version, and Chrome on Android has reported `Android 10; K` on every phone since 2023. So every current iPhone in Safari gives "iOS 18.6" and every Android phone "Android 10". The spec added the OS to the record for one reason (4.8, review G11): to tell iOS 26.0–26.1, whose home-screen audio bugs give a false "doesn't work", from 26.2 and later. `PROJECT_NOTES.md` To do 2 relies on it. Also, `where` says "Safari" for any browser on an iPhone.
- Evidence: measured in jsdom with the real strings (S4):
  - Safari on iOS 26.1 (`… CPU iPhone OS 18_6 … Version/26.1 … Safari/604.1`) → line "Test A · … · Safari · iOS 18.6: …", record `os: "iOS 18.6"`.
  - Chrome 143 on Android 16 (`Linux; Android 10; K … Chrome/143.0.0.0`) → "browser · Android 10".
  - Chrome on iOS 26 (`iPhone OS 26_0_0 … CriOS/138`) → "Safari · iOS 26.0" (right version, wrong browser).
  - WebKit confirms the fixed value is on purpose (bugs 298717, 298260); Chromium's user-agent reduction page gives the Android string.
- Fix:
  1. Copy results adds the browser's own description as a last line: `… + "\n" + ua()` (tried on the scratch copy; the tests pass). In Safari it holds `Version/26.1`, in Chrome `Chrome/143`.
  2. The next-step text asks for what the page can't read: "…send them with the rounds you heard and the phone's iOS or Android version (Settings → General → About)." See I1.
  3. In the line, show what is known instead: "Safari 26.1" from `Version/x.y`, "Chrome 143" from `Chrome/N`, and the OS version only when the string isn't one of the two fixed values.
  4. `PROJECT_NOTES.md`, "How to read": the OS in the line is not the real one on iOS 26+ in Safari or on Android.
  5. Test: the first two strings above.
- Confidence: high for Safari tabs and Android Chrome. Not known for the iPhone home-screen app: I found no source for its string on iOS 26. That is why step 2 is needed and not only step 3.

### Minor

**G2. In Test A a late beep can still play, and be counted, while the phone is locked** (minor; `index.html:1919`, `2443`)
- Problem: the audio clock is compared with the wall clock only when the page is shown again, or after the 500-ms step was stopped for more than 3 s. If the audio clock stops and starts again while the page is hidden and the step keeps running (a call, an alarm, another app's sound, or a phone that keeps timers but pauses Web Audio for a while), neither check runs. The waiting beeps then play late with the screen off, and the coach counts them.
- Evidence: measured (S1). Clock stopped from 5 s to 35 s, page hidden, step every 500 ms: at 55 s the test is still running, the bus is connected, the audio clock is at 25 s, so round 1 played at 50 s instead of 20 s. Final line: "screen off 5–66 s · longest timer gap 1 s · audio clock ran 35 of 65 s · events: audio suspended 5 s, audio running 35 s". Nothing says "stopped … cut". A careful reader can work it out from "35 of 65"; `CLAUDE.md:55` says "Late sound never plays".
- Fix: for Test A run the check on every step: `if(gap > 3 || t.method === "A")`. Tried on the scratch copy: the tests pass, and S1 ends 1.5 s after the clock stops with "audio clock ran 5 of 7 s · audio clock stopped for 2 s, the rest cut". Keep the 3-s rule for B (its track starts a little after the tap). Add S1 as a test.
- Confidence: high for the code. Whether a phone ever does this is not known.

**G3. The update to this release still runs under the old worker; the docs promise one tap** (minor; `PROJECT_NOTES.md:74`, `:161`, To do 2; `CLAUDE.md:49`)
- Problem: phones have the 2026.12.1 worker: no time limit, and it ignores `"dropChecks"`. The new worker installs into the same cache, so the old worker serves the new page. On a hung connection the tap shows "Updating…" for 12 s, the fallback reload goes to the old worker and starts a second hanging check, and the banner is back. Every tap repeats this. When the signal returns the new worker takes over without a reload, the banner still shows although page and worker are both new, and one more tap clears it. The old page did the same after 3 s, so nothing got worse. But:
  - `PROJECT_NOTES.md:161` and `:74` say one tap is enough on a weak signal. True from the next release on.
  - To do 2 asks for "one Reload tap after an update on a weak signal" on the phones. Tried with this release, that check fails.
  - `CLAUDE.md:49`: "it can never start a second check in front of the activation" holds only when the controlling worker has the limit. "An older worker ignores `"dropChecks"`; that is why the limit stays" gives the wrong reason: an older worker has no limit either. The limit is for a browser where the abort or the message doesn't end the event, and for a page closed without a tap.
- Evidence: measured in Chrome (e1), old page and worker from `51438e2`, then the working tree, server holding the page:
  - 1–11 s after the tap: "Updating…", worker waiting.
  - 13 s: page reloaded, "New version ready · Reload" again, worker still waiting. Same at 25 s.
  - second tap: the same again, 12 s later.
  - server answers: worker active, no reload, banner still shown, version 2026.12.2. Third tap: banner gone.
- Fix: docs only; the old worker can't be changed.
  - To do 2: "Update to 2026.12.2 on good signal. The weak-signal check (one tap, "Updating…") needs the release after it."
  - `CLAUDE.md:49`: correct the two sentences as above.
- Confidence: high for Chrome (measured).

**G4. A skipped reload leaves its 12-second timer running, so the page can reload by itself; and the skip has no test** (minor; `index.html:2399`, `2407`)
- Problem: `reloadNow()` drops the reload when a match has started since the tap (implementer's departure 3). The fallback timer set at line 2407 is never cancelled. If the match state ends again before the 12 s are over (a stray +1', then Reset clock), the timer reloads the page while the banner reads "New version ready · Reload" and nobody is tapping.
- Evidence: measured in Chrome (e3): tap at 0 s, +1' at 1 s, new worker in control at 10 s with no reload (correct), Reset clock at 11 s, banner back; at 12 s the page reloaded with nothing tapped. Also: with the `inMatch()` check removed from `reloadNow()`, `tests/check.mjs` and the update part of `tests/phone.mjs` both still pass.
- The departure itself is right. Measured in Chrome (e2): tap, Kick off 1 s later, new worker in control at 10 s, no reload at 10 s or at 12 s, clock running throughout; after Reset clock the banner is back and one tap reloads.
- Fix: keep the timer's id and `clearTimeout` it at the top of `reloadNow()` (tried on the scratch copy). Test in `check.mjs`: a waiting worker, tap Reload, Kick off, call the `controllerchange` listener: no reload, no update banner; after Reset clock the banner is back. jsdom reports "Not implemented: navigation" when `location.reload()` is called (seen in S3b), so the test fails if the check is removed.

**G5. What the coach reads** (minor; `index.html:415`, `428`, `1962`)
1. "Unlock after the end." With the screen off the coach can't see the end, and the page never says when the rounds come. If a method fails he hears nothing after the start beep and has no cue at all. Unlocking early spoils the run: the later rounds play with the screen on, and the line reads "screen off 3–30 s". Fix: "Then three rounds: one triple beep after 20 seconds, two after 40, three after 60 (6-minute test: after 1, 3 and 5½ minutes). Count only the rounds you hear while the screen is off. Unlock after 1 minute 10 (6-minute test: 5 minutes 45)."
2. "Ends at 1:05." reads as a time of day, and the line right under it starts with one. In `tests/screens/320x568-1c-lock-running-block.png` the two read "Ends at 1:05." and "Test A · 01:05 · …". Fix: "Test A running (65 seconds)… lock the phone now."
3. "Not during a match." also shows for a match paused or left half-way within the last 3 hours, with no way out offered. Fix: "Not during a match. To test now: Live → Reset clock."
4. To do 2 wants the runs with the silent switch on; the page doesn't mention the switch. One clause is enough: "iPhone: leave the silent switch on."

**G6. Tests that don't notice a break** (minor; `tests/check.mjs`, `tests/sw.mjs`)
- 28 more breaks, one at a time (section 6). 13 were not noticed. Three of them are harmless, because a second guard covers the same case (a second Reload tap; a test started during a match; `end()` leaving a finished check in `checks`). The ones worth a test:

| Break not noticed | Why it matters | Test to add |
|---|---|---|
| `reloadNow()` reloads into a match | departure 3; the only thing between a Reload tap and a reload mid-match | G4 |
| the 5-second heartbeat isn't saved (`index.html:1923`) | "the page was closed about N s into the test" then always says 0 s (review G8) | start A, 12 s of steps: the stored record has `running: true, beat: 10` (measured) |
| events aren't saved as they happen (`:1777`) | a page dropped while locked loses the `pause` that explains it (departure 7) | Test B, fire `pause` at 7 s: the stored record holds it before the next step |
| no check when the page is shown (`:2443`) | each of the two checks hides the other's absence; a 2-s lock is caught only by this one | hidden 2 s with the clock stopped and the step running, then shown: cut (measured: works) |
| no check after a step gap (`:1919`) | the same, for a page that wakes while still hidden | clock stopped, 30 s with no step, one step while still hidden: cut |
| Test B's track has only the first triple of rounds 2 and 3 (`:1761`) | the rounds can no longer be told apart, which is the measurement; the test looks at 0.3 s and 20 s only (`check.mjs:1407`) | peaks at 40, 41.2, 60, 61.2 and 62.4 s; silence 42.5–59.9 s |
| Test B's tones at 300 Hz (`:1765`) | pitch never checked | count sign changes in 20.00–20.18 s: about 2600 a second |
| Kick off gives the session back in between (`:2040`, `keep`) | review G6: on an iPhone the context is suspended and resumed inside one tap; the end state is the same, so nothing sees it (departure 15 says so) | make the fake `audioSession.type` a setter that keeps a history; no "auto" between the test's "playback" and the match |
| `"dropChecks"` ends only the first running check (`sw.js:27`) | two checks at once is the case review G1 measured; scenario 11 has one (`sw.mjs:279`) | two page requests hung, one message: both `waitUntil` promises settle |

**G7. "audio clock ran 105 of 65 s"** (minor; `index.html:1862`)
- Problem: the wall-clock figure is capped at the test's length, the audio-clock figure is not. When the end is found late (step frozen, or once a minute after 5 minutes in Chrome's background), the line shows more seconds than the test has.
- Evidence: measured (S2): hidden at 3 s, next step at 105 s → "audio clock ran 105 of 65 s".
- Fix: `Math.min(LT_END[t.len], …)` (tried on the scratch copy: "65 of 65 s").

**G8. Small things** (minor)
- `index.html:1681`, `1792`: Test A has no `lockTest` yet while its sound unlock is pending (up to 800 ms), so the guard in `audioMatchMode` is open. Test sound tapped 2 s before gives the audio back in that window (measured, S5: session "auto" while A is starting). A run could then start without the "playback" session and read as "doesn't work". The window is tens of milliseconds on a healthy phone. Fix: `if(!on && (lockTest || ltStarting)) return;` (tried: tests pass).
- `index.html:1904`: "round 3 skipped" is also recorded when the first triple of round 3 played and a later one was late. Say "part of round 3" when an earlier item of the round was played.
- `index.html:1807`, `1922`: Test C's silent track loops and only the page's step ends it. On a phone that keeps the track playing but freezes the page, the loop and the "playback" session stay until the app is opened again (music stays paused, a player stays on the lock screen). Not seen; accept it for the experiment and note it in "How to read".
- `index.html:1924`: `renderLockTest()` in `lockTestStep()` is redundant; `liveStep()` calls it on both of its exits.
- `index.html:1941`: in real Chrome every Test A and C line carries "events: audio running 0 s" (the context's first state change arrives after the listener is attached; seen in `npm run check:phone`'s printed lines). Leave it out like the first `playing`.
- `tests/phone.mjs:147–152`: the `…-block.png` screenshots have the sticky header over the block's first lines. Scroll the block further down before the shot.
- `PROJECT_NOTES.md`, "How to read": add "audio clock ran N of N s and no round heard → the clock ran but the phone muted the output", "screen not turned off → the run says nothing", and "to repeat a test, close and reopen the app first" (I4).

**G9. Not from this change: the planner breaks a rule now and then in "units, 9 outfield"** (minor; outside the scope of spec 02)
- Problem: `npm test` can fail by chance on a planner rule. The planner code is identical to `51438e2` (the diff touches the CSS, the HTML of Match settings, and the script from the sound section on).
- Evidence: one of about 30 runs of `tests/check.mjs` during this review printed "units, 9 outfield: Цецо waits 15' on the bench (limit 11')". `RUNS=150` with the new page then passed. `RUNS=150` with the old page (`PAGE=` a copy of `51438e2:index.html`) printed "units, 9 outfield: 3 changes at 15' (max 2)" twice. Together 2 or 3 failures in about 390 plans of that scenario (the two equal lines may be one plan), so a normal `npm test` (3 plans) fails by chance roughly once in 40 to 60 runs.
- Fix: a To do line in `PROJECT_NOTES.md` (Units mode with 9 outfield players sometimes plans 3 changes at once or a 15-minute wait). Not a reason to hold this change, but a failure of that scenario while working on spec 02 or 03 is this, not a regression.

## 3. Improvements

| # | Change | Why | Cost | Recommendation |
|---|---|---|---|---|
| I1 | The copied text ends with a line to fill in: "Heard: A … · B … · C … · iOS/Android version …" | The coach answers in the same message; it carries the version the page can't read (G1) | One line | Do now |
| I2 | An end signal in all three tests: two long beeps (`half`) at 65 s / 5:35 | The coach knows when to unlock without a watch, and it is a fourth data point | Small; changes the pinned schedule and the WAV | Later |
| I3 | Test C2: C with a track that is not fully silent (for example 40 Hz at −60 dB) | Chrome gives silent audio no background exemption, and after 5 minutes hidden its timers run once a minute. C's 5:30 round on Android will probably be skipped | One button, a few lines, one more run for the coach | Later: only if C passes 1 minute and skips round 3 in the 6-minute run on Android (as the spec decided) |
| I4 | Say in "How to read" that a repeat needs a fresh start; later, keep a run number since the page loaded in the record | After B or C the page has played media; a second A in the same session may pass for that reason and not on its own | Docs: one line. Counter: two lines | Do now (docs); Later (counter) |
| I5 | Measure Test B's lag from its first `playing` event, not from the tap | A start-up delay over 2 s would read as "track stopped for 2 s". Chrome started in under 0.1 s | A few lines | Skip unless a phone shows it |
| I6 | An update step in `tests/phone.mjs`: Reload tap, Kick off, no reload (e2) | Pins departure 3 in a real browser | About 16 s more per run | Later; the jsdom test of G4 is enough for now |

## 4. The questions asked

| Question | Answer | Evidence |
|---|---|---|
| Can the locked-screen test disturb a real match? | No. | Buttons disabled and `ltStart()` refuses while `inMatch()` (`:1787`, `:1968`); Kick off ends a test before it touches the audio (`:2040`); +1', a re-plan or Done end it within one step (`:1918`); the test's leftover oscillators hang on a disconnected bus (checked in "lock test: guards"); its saved data is `state.ui.lockTest` only, which Backup doesn't carry; a reload turns a running record into "closed" and nothing else. Breaks of each guard are caught (section 6). |
| A test left running? | Ends by itself at 65 s / 5:35, also while hidden, and gives the audio back. If the page is frozen it ends at the next step. | "lock test: screen off". The one case that can linger is C's loop on a frozen page (G8). |
| Is the `sw.js` limit and `"dropChecks"` right (race, `expired`, timer, older workers)? | Yes. | The event ends at 10 s whether the abort works or not (scenarios 9, 10a, 10b); nothing is stored or sent after expiry, also when the body arrives later; `end()` is idempotent and clears the timer; a quick check leaves no timer; the first open has no limit. An older worker ignores the message without error (`51438e2:sw.js` handles only `"skipWaiting"`); see G3 for what that means for this release. Gap: two checks at once (G6). |
| Is departure 3 (no reload into a match) correct? | Yes; one leftover timer (G4), and no test. | e2, e3. |
| Is the WAV correct? | Yes. | Chrome decodes it: 65.0 s (335.0 s for 6 minutes), mono. Every tone of the schedule is where it should be, 2000 Hz for the start beep and 2600 Hz for the rounds (strongest component, next one 2–4 %), peaks 11,468 and 19,660 (0.35 and 0.6 of full scale), exact silence between. An `<audio>` element plays both files and loops the 5-s silent one. The sine is about 3 dB quieter than the square wave of Test A at the same peak; fine for a test. |
| Memory or battery cost? | None that can be measured. | 6-minute track: 5,360,044 bytes, built in 1 ms, blob in 2 ms (desktop), released at the end (URL revoked, `src` removed). The new work in the 500-ms step: 3 µs per step idle and during a match in desktop Chrome (the whole step during a match: 74 µs). One 65-s test saves the state 14 times (about 5 KB each). No timer was added. |
| iPhone and Android? | See below. | |
| Is the text clear? | The steps are; the timing is not (G5). | |

**Platforms** (nothing was run on a device)
- **iPhone, Safari tab and home-screen app.** 8 kHz 16-bit mono PCM in a WAV is a format iOS plays; `play()` is called inside the tap with nothing awaited before it. High confidence for the format, medium for a `blob:` address in a home-screen app. Test B is the one most likely to pass. Test A may pass since iOS 17.5 (WebKit 261554). Test C depends on the page's timers running while a track plays with the phone locked; an Apple forum thread says the page's script stops at the lock, so C may well fail on iPhone. Low to medium confidence either way; that is what the test is for.
- **Android Chrome.** `navigator.audioSession` doesn't exist there (the record says so). Since Chrome 136 an audio context can report `"interrupted"`; the code treats every state other than `"running"` the same way and logs the name, so nothing breaks (medium confidence on the version). Silent audio earns no background exemption (Chrome's own description, from 2017 and 2021): expect C to pass 1 minute and to skip the 5:30 round of the 6-minute run (I3).
- **Both.** The lock-screen player gets a title and is cleared at the end; a touch on it is logged as `pause` or as an audio state.

## 5. Departures from the spec (implementation notes, section 2)

| # | Departure | Verdict |
|---|---|---|
| 1 | `end()` also clears the timer and leaves `checks` | Sound. Needed for a body that never ends. |
| 2 | `await oldText` before the `expired` check | Sound. One fewer step between the check and the writes. |
| 3 | No reload into a match started after the tap | Correct (e2). Cancel the timer and add a test (G4). |
| 4 | Test C hidden without `Audio`/`Blob` | Sound. |
| 5 | A late cut ends the test | Sound. The line then says why. |
| 6 | Test A's record is saved once the unlock succeeded | Sound, but it opens the short window of G8. |
| 7 | Events saved as they happen | Sound. No test (G6). |
| 8 | "Ends at 1:05" is test time | Ambiguous on screen (G5). |
| 9 | Result-line wording | Fine. "track at 65 s, playing" at a normal end is right: the step ends the test a moment before the track does. |
| 10 | "New worker in control" shown by `controllerchange` | Sound, and stricter than the spec's idea. |
| 11 | Step 5a also sets a new version | Sound. |
| 12 | `PARTS=`, B and C in real Chrome, `blob:` not "another website" | Sound. |
| 13 | `details.panel>summary` | Sound. Only one panel uses the rule. |
| 14 | 6-minute WAV is 335 s | Sound (5,360,044 bytes measured). |
| 15 | "setRunning doesn't end the test" caught only through the reason | True, and the `keep` argument is not caught at all (G6). |

Spec points not done or done wrongly: none found. Every scenario of section 2, every step of section 3 and every check of 4.9 is there.

## 6. Deliberate breaks

**The implementer's 26** (notes, section 3), run again from a scratch folder: 13 of 13 (`sw.js`), 8 of 8 (`index.html`), 5 of 5 (update flow) caught.

**28 more** (one exact replacement each, scratch copies, `SW=` / `PAGE=` / `APP_DIR=`):

| File, test | Break | Result |
|---|---|---|
| `sw.js`, `sw.mjs` | `end()` doesn't abort the fetch | caught (9, 11) |
| | `expired` checked before the body is read, not after | caught (10b) |
| | the stored page isn't returned first | caught (5, 6) |
| | `PAGE_CHECK_MS` 30 s | caught (9, 10) |
| | `"dropChecks"` ends only the first running check | **not caught** |
| | `end()` leaves the check in `checks` | not caught (harmless) |
| `index.html`, `check.mjs` | no lag check for Test B's track | caught |
| | a match doesn't end the test (`lockTestStep`) | caught |
| | the record isn't kept open when the end comes hidden | caught |
| | a running record at load isn't closed | caught |
| | C's track doesn't loop | caught |
| | the test's end doesn't stop the track | caught |
| | Test sound not disabled during a test | caught |
| | A's tones go straight to the speaker | caught |
| | an installing worker isn't watched | caught |
| | `reloadNow()` reloads into a match | **not caught** |
| | the 5-s heartbeat isn't saved | **not caught** |
| | events aren't saved as they happen | **not caught** |
| | no lag check after a step gap | **not caught** |
| | no lag check when the page is shown | **not caught** |
| | B's track has only the first triple of rounds 2 and 3 | **not caught** |
| | B's tones at 300 Hz | **not caught** |
| | Kick off gives the session back in between | **not caught** |
| | a second Reload tap isn't ignored (`if(updating) return`) | not caught (harmless: the "Updating…" banner has no action) |
| | `ltStart()` without its `inMatch()` check | not caught (harmless: disabled buttons, a second check after the unlock, and the step) |
| update flow, `phone.mjs` | fallback reload after 3 s again | caught (5a) |
| | `"dropChecks"` never reaches the controller | caught (5) |
| | `reloadNow()` reloads into a match | **not caught** |

## 7. Confirmed OK

- **Match alerts:** `beep()` schedules exactly what it did (the pinned test, and the code is the same lines moved into `schedulePattern()`). `audioMatchMode()` differs only by its first line, which does nothing when no test runs. `liveStep()` gained one call at the top that returns at once, and one draw call.
- **Update flow in Chrome:** page-only update, no banner during a match on Live and Match, banner after Reset clock, new worker with a new cache, new worker in the same cache (this release's path), hung check with and without `"dropChecks"`, offline after the update. One tap in each.
- **`sw.js`:** all 15 scenarios; the old `sw.js` fails 9, 10 and 11 as the notes say.
- **`"dropChecks"` then `"skipWaiting"`** in that order, to the right workers; "Updating…" until the reload; a worker already installing gets its banner.
- **The lock test's guards:** Test sound, Sound alerts Off, Make lineups, Reset clock, full time and `settleOldMatch()` can't give the audio back during a test; +1' with sound on ends the test and leaves the session with the (paused) match, like any paused match (S6).
- **Late sound on return:** A's bus is cut when the clock is more than 1 s behind, B's track when it is more than 2 s behind, figures read before the clean-up; C plays nothing 2 s late or more.
- **Layout:** the block wraps at 320 px in all three states, 44-px targets, 16-px select, dark mode readable (screenshots looked at).
- **Conventions:** no `alert/confirm/prompt`; storage key unchanged; `state.ui.lockTest` has its migration line; `APP_VERSION` 2026.12.2; `ASSETS_HASH` unchanged and enforced; `MediaMetadata`, `mediaSession`, `Audio`, `Blob`, `URL.createObjectURL` all guarded; result lines go through `esc()`.
- **Docs:** `CLAUDE.md` and `PROJECT_NOTES.md` match the code except for the sentences named in G2 and G3.

## 8. Verdict

Ship. No blocker and no regression: the match alerts are untouched in behaviour, and the Reload tap is better than before in every case measured (never worse on the old worker, one tap in about a second on the new one).

Before the coach runs the experiment: G1 (the browser's own description in the copied text, and ask for the OS version) and G5 (say when the rounds come and when to unlock). Without them the first set of results is likely to need a second round. With them: G2, G4, G7 and the first point of G8 (one line each, all tried on a scratch copy with `check.mjs` passing), the doc sentences of G3, and the tests of G6. I1 and the doc line of I4 are worth doing in the same pass. The rest can wait for the results.

## Sources

- WebKit 298717 and 298260 (Safari on iOS 26 reports `OS 18_6` on purpose): https://bugs.webkit.org/show_bug.cgi?id=298717, https://bugs.webkit.org/show_bug.cgi?id=298260
- Niels Leenheer, the user-agent string of Safari on iOS 26 (`Version/26.0` stays true; Chrome and Firefox on iOS still report the real OS): https://nielsleenheer.com/articles/2025/the-user-agent-string-of-safari-on-ios-26-and-macos-26/
- Chromium, user-agent reduction (`Android 10; K` on every Android phone since Chrome 110): https://chromium.org/updates/ua-reduction, https://developer.chrome.com/blog/user-agent-reduction-android-model-and-version
- Chrome, background tabs (silent audio gets no exemption): https://developer.chrome.com/blog/background_tabs
- Chrome 88, timer throttling (once a minute after 5 minutes hidden): https://developer.chrome.com/blog/timer-throttling-in-chrome-88
- Chromium, intent to ship the audio context "interrupted" state (136, Android included): https://groups.google.com/a/chromium.org/g/blink-dev/c/iNj-OIZ1T3Q
- Apple Developer Forums, audio on the lock screen in a home-screen app (the page's script stops at the lock): https://developer.apple.com/forums/thread/762582
- WebKit 261554 (audio context with "playback" keeps running in the background) and 291892 (iOS 26 home-screen audio): https://bugs.webkit.org/show_bug.cgi?id=261554, https://bugs.webkit.org/show_bug.cgi?id=291892

Not verified on a device: every iPhone and Android statement above. The update measurements are from desktop headless Chrome; Safari was not run.

## 9. Decisions and fixes

Applied on 2026-12-10 to the same uncommitted working tree. `APP_VERSION` stays `2026.12.2`, `ASSETS_HASH` stays `a91e813e`. Where the review offered a choice, the safer option was taken. Scratch files (breaks, logs): `C:\Users\Simos\AppData\Local\Temp\claude\s\077187071422\scratchpad\fix02\`.

| # | Decision | What was done |
|---|---|---|
| G1 | Done, all five steps | `ltOS()` gives the OS version only where the user agent really carries it: iOS `18_6` without `Version/18.` → "iOS"; `Android 10; K)` → "Android". New `ltBrowser()` ("Safari 26.1", "Chrome 143", Chrome/Firefox/Edge on iOS, Samsung Internet, Edge on Android; "" for an iPhone home-screen app) saved in the record as `browser`; the line shows "home-screen app" or the browser, then the OS. Copy results adds `ua()` (step 1). The next step after all three asks for the iOS/Android version and where to find it (step 2). `PROJECT_NOTES.md`, "How to read" (step 4). Test "lock test: the phone in the line" with the review's two strings (step 5). |
| G2 | Done | Test A's clock is compared on every step (`gap > 3 \|\| t.method === "A"`); B keeps the 3-s rule. S1 is a test ("lock test: late sound while hidden"): cut within 2 s, line "audio clock stopped for 2 s, the rest cut". `CLAUDE.md` says so. |
| G3 | Done (docs only) | `PROJECT_NOTES.md`: To do 2 says to update the phones to 2026.12.2 on good signal and that the weak-signal check needs the release after it; Features and Hosting say "one tap on a weak signal" holds from 2026.12.2 on. `CLAUDE.md`: the two sentences corrected (the fallback is safe when the controlling worker has the limit; an older worker has neither the limit nor `"dropChecks"`; why the limit stays). |
| G4 | Done | `fallbackTimer` kept and cleared at the top of `reloadNow()`. Test "update: no reload into a match": a waiting worker, Reload tap, Kick off, `controllerchange`: no reload, no update banner, timer cleared; Reset clock: banner back; the held 12-s callback run: still no reload (jsdom reports a reload as "Not implemented: navigation"). |
| G5 | Done, the suggested wording | Block text: "iPhone: leave the silent switch on." and "Then three rounds: one triple beep after 20 seconds, two after 40, three after 60 (6-minute test: after 1, 3 and 5½ minutes). … Unlock after 1 minute 10 (6-minute test: 5 minutes 45)." Running: "Test A running (65 seconds)… lock the phone now." (6 minutes: "(5 minutes 35)"). Match note: "Not during a match. To test now: Live → Reset clock." Checked at 320 px (`320x568-1b/1c/1d-lock-*-block.png`): wraps, no offenders. `ltClock()` removed (unused). |
| G6 | Done, all nine tests | `reloadNow()` into a match: "update: no reload into a match". Heartbeat and events saved at once: "lock test: saved while it runs". Check on return and after a step gap: "lock test: late sound while hidden" (with B, since A now checks every step). B's rounds 2–3 and silence between, and pitch (2600 / 2000 Hz from sign changes): "lock test B". Kick off's session: the fake `audioSession.type` keeps a history; "lock test: guards" checks no "auto" between the test and the match. Two hung checks: `sw.mjs` scenario "11b dropChecks, two checks". |
| G7 | Done | `clockRan` capped at `LT_END[t.len]`; test: hidden at 3 s, next step at 105 s → "audio clock ran 65 of 65 s". |
| G8 | One-liners done; one item Later | Done: `audioMatchMode` ignores a give-back while `ltStarting` (test in "lock test: guards"); "part of round N skipped" when an earlier triple of the round played (record `[n, late, "part"]`; test in "lock test C"); `renderLockTest()` removed from `lockTestStep()`; "audio running" under 2 s left out of the line like the first `playing` (test in "lock test: the phone in the line"); the block screenshots hide the sticky header (Playwright's `style` option; scrolling can't help once the block is taller than the screen); "How to read": "ran N of N s and no round heard", "screen not turned off", "close and reopen the app to repeat", and C's loop on a frozen page. Later (To do 5): stopping C's loop by itself if spec 03 builds on C. |
| G9 | To do line only | `PROJECT_NOTES.md` To do 4. The planner is unchanged. |
| I1 | Done | The copied text ends with "Heard: A … · B … · C … · iOS/Android version …"; toast "Copied. Fill in the last line, then send it."; checked in "lock test A". |
| I2 | Later | To do 5. |
| I3 | Later | To do 5. |
| I4 | Docs now, counter Later | "How to read": close and reopen the app before repeating a test. The run counter is in To do 5. |
| I5 | Later | To do 5. |
| I6 | Later | To do 5 (the jsdom test of G4 covers it for now). |

**Deliberate breaks for the fixes** (one exact replacement each, scratch copies only, `SW=` / `PAGE=`; script `fix02\breaks.mjs`, log `fix02\breaks.log`). "Caught" means the named test failed, not only a non-zero exit.

| # | Finding | Break | Test | Result |
|---|---|---|---|---|
| F1 | G6 | `"dropChecks"` ends only the first running check | `sw.mjs` 11b | caught |
| F2 | G2 | Test A checked only after a gap or on return | late sound while hidden | caught |
| F3 | G4 | skipped reload leaves the 12-s timer running | no reload into a match | caught |
| F4 | G4, G6 | `reloadNow()` reloads into a match | no reload into a match | caught |
| F5 | G7 | audio-clock figure not capped | late sound while hidden | caught ("105 of 65 s") |
| F6 | G8 | give-back not ignored while Test A is starting | guards | caught |
| F7 | G1 | iOS fixed `18_6` shown as the version | the phone in the line | caught |
| F8 | G1 | Android fixed `10` shown as the version | the phone in the line | caught |
| F9 | G1 | browser not in the line (old "Safari"/"browser") | the phone in the line | caught |
| F10 | G1 | browser's description not copied | the phone in the line | caught |
| F11 | I1 | no "Heard: …" line | lock test A | caught |
| F12 | G1 | next step doesn't ask for the OS version | the phone in the line | caught |
| F13 | G8 | part of a round recorded as the whole round | lock test C | caught |
| F14 | G8 | "audio running 0 s" shown | the phone in the line | caught |
| F15 | G6 | heartbeat not saved | saved while it runs | caught |
| F16 | G6 | events not saved as they happen | saved while it runs | caught |
| F17 | G6 | no check in the step at all | late sound while hidden | caught |
| F18 | G6 | no check after a step gap for B | late sound while hidden | caught |
| F19 | G6 | no check when the page is shown | late sound while hidden | caught |
| F20 | G6 | B's track has only the first triple of rounds 2 and 3 | lock test B | caught |
| F21 | G6 | B's tones at 300 Hz | lock test B | caught (296 Hz measured) |
| F22 | G6 | Kick off gives the session back in between | guards | caught ("auto → playback") |

**22 of 22 caught.** The implementer's 26 breaks (`fix02\impl-breaks.mjs`, a copy of `impl02\breaks.mjs` with its own output folder) were run again on the fixed code: **26 of 26 caught** (13 `sw.js`, 8 `index.html`, 5 update flow). Not given a break: the G5 wording (text, checked by exact-text assertions), the G8 screenshot change (not a guard), the docs.

**Checks after the fixes:** `npm test` passes (Make lineups, 11 outfield: 227 ms). `RUNS=10 npm test` passes first time (202 ms; the G9 planner flake didn't show). `npm run check:phone`: no offenders; update part all 7 steps in 40 s; one tap on a hung check 1.3 s with `"dropChecks"`, 11.2 s with the limit alone.
