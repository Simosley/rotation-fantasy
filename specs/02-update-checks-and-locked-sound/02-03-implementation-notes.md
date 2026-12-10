# 02-03 Implementation notes: update-check time limit, service-worker tests, locked-screen sound test

**Implements:** `02-01-spec.md` revision 2 (after `02-02-review.md`), all sections.
**Date:** 2026-12-10. **Release:** `APP_VERSION` 2026.12.2; `ASSETS_HASH` stays `a91e813e` (no cached file other than `index.html` changed; `npm test` confirms it).
**Environment:** Windows 11, Node 24.21, jsdom 26.1, playwright-core with the installed Chrome (headless). Nothing was run on a real phone.
**Not committed:** every change is left in the working tree.

## 1. What was built

### Section 1: one Reload tap works on weak signal
- `sw.js`: `PAGE_CHECK_MS = 10000` with the comment the spec asks for (and the slow-connection limit); a module-level `checks` set. With a stored copy, each background page check is `{ctl: AbortController, expired, end()}`; one `setTimeout(end, PAGE_CHECK_MS)`; `e.waitUntil(Promise.race([update, limit]))`. The check is `fetch("./index.html", {cache:"no-cache", signal})` → `!res.ok` → null → `text = await res.clone().text()` → `old = await oldText` → `if(expired) return null` → the two `put`s and `notifyUpdate` as before; any error → null; `finally` clears the timer and leaves `checks`. With no stored copy (first open) there is no limit and the check is not in `checks` (commented). `message`: `"skipWaiting"` as before, `"dropChecks"` ends every running check, anything else does nothing. The other-file branch is unchanged. The page check is one shared function, `pageCheck()`, used by both branches.
- `index.html`: `UPDATE_FALLBACK_MS = 12000` with the spec's comment. `reloadForUpdate()` posts `"dropChecks"` to `navigator.serviceWorker.controller` first (guarded), then works as before with the fallback at 12 s. From the tap until the reload the banner reads "Updating…" (class `update updating`, no action, a second tap does nothing); never during a match, as before. `registerWorker()` also watches a worker that is already in `reg.installing` when `register()` resolves.

### Section 2: `tests/sw.mjs`
- New file, wired as `"test": "node tests/check.mjs && node tests/sw.mjs"`. `SW=<path>` checks another copy. No new dependency.
- Harness as specified: `sb.self = sb` in a `vm` context; `location` = `https://simosley.github.io/rotation-fantasy/sw.js`; a `Request` subclass resolving relative addresses; `FILES`/`ASSETS_HASH` read from the source text; recorded listeners and events; fake `CacheStorage`/`Cache` (`put` reads the body first and rejects if that fails; `match` returns a new `Response` each time; `ignoreSearch`); fake `fetch` that answers, rejects, hangs until the signal aborts, or answers headers with a body that errors on abort / ignores the abort; fake `clients` (`matchAll`, `get`, `claim`, recorded `postMessage`) and `skipWaiting`; fake timers with `advance(ms)` and `setImmediate` flushes.
- All 15 scenarios of the spec, named "1 install" … "15 file not stored", failures printed like `check.mjs`, exit code 1. Runs in under a second.

### Section 3: update flow in `tests/phone.mjs`
- The static server is now `makeServer(root, port, pagePaths)`, with `holdPage` (page requests held unanswered), `release()` and `close()`. The layout part is unchanged apart from the lock-test states (4.10).
- The update part runs after the layout loop at 375 × 667 with the iPhone user agent, in its own browser context: it copies `index.html`, `sw.js`, `manifest.webmanifest`, `icons/`, `fonts/` into `mkdtemp(tmpdir()/rota-update-)/rotation-fantasy/` (`APP_DIR=<folder>` copies another folder), serves the copy's parent on `PORT + 1`, and deletes the temp folder in a `finally` that runs before the final `process.exit`. It never touches the repository.
- Versions are read from and written to the copy with regular expressions (an edit that replaces nothing fails the step); the test never hard-codes `2026.12.2`. In-page values read with `await` are polled from Node every 200 ms. The update banner is `#banner.update`. A real reload is detected with `window.__mark`; a new worker taking control with a `controllerchange` listener that writes to `sessionStorage`; reloads are counted with an init script.
- Steps 1–7 of the spec, each with a time limit, a named problem on failure and one printed line with its time; the part stops at the first failed step (later steps depend on it).

### Section 4: locked-screen sound test
- Match settings, under Test sound: a closed `<details id="lockTest">` "Sound with the screen locked (test)" with the spec's text, Length (1 minute / 6 minutes) and "Use 6 minutes after a 1-minute run worked.", buttons A/B/C (hidden by need), "Not during a match." while `inMatch()`, "Test X running… lock the phone now. Ends at 1:05." with Stop while a test runs, the result lines (newest first), what to run next, Copy results.
- `schedulePattern(ctx, dest, kind, t0)` is shared by `beep()` and the test. `beep()` is unchanged in behaviour: its times, pitches, gains and wiring were pinned in `check.mjs` ("beep patterns (pinned)") and run against the old code before the refactor, and the pin was shown to fail with a changed gain.
- A: inside the tap `audioMatchMode(true)` + `audioUnlock()`; every tone of the schedule on the audio clock through one bus gain; `ctx0`/`wall0` recorded; context `statechange` logged. B: an 8 kHz mono 16-bit PCM WAV built in memory with sine tones at `round(gain × 32767)` and 10-ms fades, `audio/wav` blob, `new Audio(url).play()` with no `await` before it; track events logged; pause, remove and revoke at the end. C: a 5-s silent WAV looping, `play()` first, then `audioUnlock()`; `lockTestStep()` plays each due beep through `schedulePattern`, skipping and recording any beep 2 s late or more.
- `lockTestStep()` at the top of `liveStep()` (no new timer): longest gap between steps, C's beeps, a heartbeat saved every 5 s, the end at 65 / 335 s, the end when `inMatch()` becomes true. Return check on `visibilitychange` to visible (before anything else) and after a step gap over 3 s: A's audio clock more than 1 s behind the wall clock, or B's track more than 2 s behind, is cut at once and recorded; figures are read before any clean-up. `setRunning(true)` ends a running test first without giving the session back when sound is on. `audioMatchMode(on)` starts with `if(!on && lockTest) return;`. The end clears `lockTest` first and then gives the session back unless a match runs with sound on; it clears the Media Session (guarded). An end while the page is hidden stops the sound then and keeps the record open until the page is shown.
- `state.ui.lockTest = {A, B, C}` (migration line next to the other `state.ui` default), only the last run per method, saved at the start (`running: true`), every 5 s and at the end, with the fields of 4.8 (`at, len, running, beat, screenOff, maxGap, clockRan (A), trackAt (B, C), lateStopped, skipped (C), events (≤ 40), os, app, standalone, audioSession`) plus `wall`, `track`, `end`, `endSec`. A record still `running` at page load becomes `closed: true`.
- `check.mjs`: the `openPage()` additions of 4.9 and every check listed there (section 6 of the file); `phone.mjs`: the 4.10 layout states at every width.

### Section 5: docs
- `PROJECT_NOTES.md`: features, "Fixed so far" (spec 02 block), To do (old 2, 3, 4 done; 5 replaced by "Run the locked-screen test"; landscape renumbered; later ideas A2 and no-op Media Session handlers), "How to read the locked-screen test", hosting note, "How it was tested".
- `CLAUDE.md`: `tests/sw.mjs`, `SW=`, `APP_DIR=`, `PARTS=`, the update part; `PAGE_CHECK_MS` / `UPDATE_FALLBACK_MS` and the slow-connection limit; `"dropChecks"`; "and the locked-screen test" in the Sound alerts Off rule; the lock test stays out of matches and `audioMatchMode(false)` is ignored while it runs; the new `openPage()` fakes; a note on the speed check.

## 2. Where this departs from the spec, and why

1. **`end()` also clears the timer and leaves `checks`** (the spec puts both in the check's `finally`). With a body that ignores the abort and never ends, the `finally` never runs, so the expired check would stay in `checks` for the worker's life. Both places now do it; both are idempotent.
2. **`await oldText` moved before the `expired` check** (the spec lists `text` → `expired` → `put`). One fewer `await` between the check and the writes; the stored copy's text is already read, so nothing changes otherwise.
3. **The reload after a Reload tap is skipped if a match started in the meantime** (`reloadNow()`, used by the 12-s fallback and by `controllerchange`). The spec is silent; with the fallback now 12 s instead of 3 s, a Kick off right after a Reload tap could otherwise reload the page into a running match. The banner comes back after the match. The new worker still activates. *After review 02-04 (G4): the skipped reload also cancels the 12-s fallback timer, and "update: no reload into a match" tests both.*
4. **Test C is hidden unless the phone has both Web Audio and `Audio`/`Blob`** (the spec says "A and C need Web Audio"). C plays a track too. The spec's check ("`audio:false` hides A and C, not B") still holds.
5. **A late-clock or late-track cut ends the test** (the spec says disconnect/pause and record; it doesn't say whether the run continues). Nothing is left to measure once the sound is cut, and the record then says why it ended.
6. **Test A's start record is saved when the sound unlock succeeds** (at most 800 ms after the tap), not in the tap itself: a test only exists once the context runs. B and C save at the tap; if `play()` or the unlock then fails, their previous record comes back ("no test").
7. **Track and context events are saved as they happen** (`ltLog()` calls `save()`), not only at the 5-s heartbeat: a phone that drops the page while locked would otherwise lose them. Found while checking B and C in real Chrome.
8. **"Ends at 1:05" is the test time from the tap (m:ss)**, 5:35 for 6 minutes. The spec's example fits this reading. *Replaced after review 02-04 (G5): "Test A running (65 seconds)… lock the phone now." (6 minutes: "(5 minutes 35)").*
9. **Result-line wording**, close to the spec's examples: "screen not turned off" when the page was never hidden; "screen off 4–end s" when it was still hidden at the last save; "audio clock ran X of Y s" always for A, plus "audio clock stopped for N s, the rest cut" after a cut; "track at N s, playing/paused/ended" for B and "track playing/paused" for C (its 5-s loop makes the position meaningless); "round N skipped, N s late" for C; "events: …" without the first `playing` (under 2 s), at most 8; "stopped at N s" / "ended by Kick off at N s" / "ended by the match at N s". Gaps are rounded to whole seconds in the line, kept to 0.1 s in the record.
10. **Step 4a: "new worker in control" is shown by a `controllerchange` in the old page** (written to `sessionStorage`) plus `registration.waiting === null` and 11 files in `rota-test0002`, not by fetching `registration.active.scriptURL`: that fetch goes to the server, which always has the newest `sw.js`, so it can't tell which worker is active. The same proof is used in steps 4, 5 and 5a.
11. **Step 5a also sets a new version (9999.1.3)** when it removes the `"dropChecks"` line, so "load that version first" is checked rather than assumed.
12. **`phone.mjs` additions not in the spec:** `PARTS=layout|update` (runs one part; the break runs use `PARTS=update`); at 375 px, Tests B and C are also started and stopped in real Chrome (their track must report `playing`), because jsdom can only check them against fakes; `blob:`/`data:` requests no longer count as "another website" (the B/C tracks are `blob:` URLs).
13. **CSS:** `details.panel summary` became `details.panel>summary`, so the nested lock-test summary doesn't get the panel summary's style and "+/–" sign.
14. **The 6-minute WAV is 335 s, 5.36 MB** (the spec's 5.76 MB is for 360 s). The track only needs to last until the end offset.
15. **Deliberate break "setRunning doesn't end the test"** is caught only through the record's reason. Without the line in `setRunning()`, the same tap's `liveStep()` ends the test through the `inMatch()` rule, with the same session outcome; the check reads "ended by Kick off" in the line. The line is kept because it ends the test before `setRunning()` touches the audio session (review G6).

## 3. Deliberate breaks

Every break is one exact replacement (it must match exactly once) in a scratch copy under `C:\Users\Simos\AppData\Local\Temp\claude\s\077187071422\scratchpad\impl02\breaks\`, created by `breaks.mjs` in the same scratch folder; the repository's files were never edited for a break. Run against the final code. "Caught" = the named test exited with code 1; the first messages are shown.

| # | Spec section, test | Break | Result | First messages |
|---|---|---|---|---|
| 1 | 2 (`SW=`, `node tests/sw.mjs`) | no {cache:"reload"} | caught (0 s) | 1 install: not every file is fetched with cache:"reload": default, default, default, default, default, default, default, default, default, default, default |
| 2 | 2 (`SW=`, `node tests/sw.mjs`) | activate deletes every cache | caught (0 s) | 2 activate: caches left: |
| 3 | 2 (`SW=`, `node tests/sw.mjs`) | skipWaiting on any message | caught (0 s) | 3 messages: a message other than "skipWaiting" called skipWaiting() ; 3 messages: "skipWaiting" didn't call skipWaiting() |
| 4 | 2 (`SW=`, `node tests/sw.mjs`) | the limit removed | caught (0 s) | 9 hung network: the waitUntil promise is still pending at 10 s ; 9 hung network: the fetch's signal wasn't aborted ; 10 hung body: (a) body errors on abort: the event is still alive at 10 s |
| 5 | 2 (`SW=`, `node tests/sw.mjs`) | the limit also on the first open | caught (0 s) | 12 first open, slow: "dropChecks" aborted the first-open fetch ; 12 first open, slow: the first open didn't return the page from the network after 30 s ; 12 first open, slow: the first-open page wasn't stored |
| 6 | 2 (`SW=`, `node tests/sw.mjs`) | the expired check removed | caught (0 s) | 10 hung body: (b) body ignores the abort: stored (2) or sent (2) after the limit |
| 7 | 2 (`SW=`, `node tests/sw.mjs`) | waitUntil(update) without the race | caught (0 s) | 10 hung body: (b) body ignores the abort: the event is still alive at 10 s |
| 8 | 2 (`SW=`, `node tests/sw.mjs`) | timer not cleared | caught (0 s) | 5 page same text: timers left after a quick check: 1 (the time limit isn't cleared) |
| 9 | 2 (`SW=`, `node tests/sw.mjs`) | "dropChecks" ignored | caught (0 s) | 11 dropChecks: "dropChecks" didn't end the waitUntil promise at once ; 11 dropChecks: "dropChecks" didn't abort the fetch |
| 10 | 2 (`SW=`, `node tests/sw.mjs`) | notifyUpdate when the text is the same | caught (0 s) | 5 page same text: a message was sent although the page didn't change |
| 11 | 2 (`SW=`, `node tests/sw.mjs`) | isPage true for every path | caught (0 s) | 7 which address is the page: /rotation-fantasy/fonts/OFL.txt is answered as "<!doctype html><p>old page</p>", not as itself ; 7 which address is the page: /other-app/ is answered as "<!doctype html><p>old page</p>", not as itself  |
| 12 | 2 (`SW=`, `node tests/sw.mjs`) | ignoreSearch dropped | caught (0 s) | 14 stored file: stored file?v=2: not from the cache ; 14 stored file: stored file?v=2: the network was asked |
| 13 | 2 (`SW=`, `node tests/sw.mjs`) | storing non-ok responses | caught (0 s) | 15 file not stored: 404: stored, expected not stored ; 15 file not stored: 500: stored, expected not stored |
| 14 | 4.9 (`PAGE=`, `node tests/check.mjs`) | Test A not disabled during a match | caught (28 s) | lock test: guards: the test buttons aren't disabled during a match |
| 15 | 4.9 (`PAGE=`, `node tests/check.mjs`) | WAV data size off by one second | caught (24 s) | lock test B: data size 1056000, expected 1,040,000 ; lock test C: not a silent 5-s track: 96000 bytes |
| 16 | 4.9 (`PAGE=`, `node tests/check.mjs`) | session not given back after the test | caught (24 s) | lock test A: the session isn't given back after the test (playback) ; lock test A: Stop: session playback, line "Test A · 00:58 · 1 min · browser · other: screen not turned off · longest timer gap 1 s · audio clock ran 5 of 5 s ·  |
| 17 | 4.9 (`PAGE=`, `node tests/check.mjs`) | Test sound gives the session back during a test | caught (24 s) | lock test: guards: Test sound gave the session back during a test ; lock test: guards: Sound alerts Off gave the session back during a test ; lock test: guards: Make lineups gave the session back or ended the test |
| 18 | 4.9 (`PAGE=`, `node tests/check.mjs`) | late beeps not stopped on return | caught (23 s) | lock test A: late clock: late beeps weren't cut on return (the bus is still connected) ; lock test A: late clock: lateStopped 30, expected about 30 ; lock test A: late clock: result line: "Test A · 00:58 · 1 min · Safari · iOS 18. |
| 19 | 4.9 (`PAGE=`, `node tests/check.mjs`) | C plays a round 40 s late | caught (23 s) | lock test C: round 2 played late (9 tones) ; lock test C: skipped: [] ; lock test C: expected round 3 (9 tones) on time, got 15 |
| 20 | 4.9 (`PAGE=`, `node tests/check.mjs`) | start record not saved | caught (24 s) | lock test A: no running record saved at the start: undefined |
| 21 | 4.9 (`PAGE=`, `node tests/check.mjs`) | setRunning doesn't end the test | caught (24 s) | lock test: guards: Kick off didn't end the test: "Test A · 00:59 · 1 min · browser · other: screen not turned off · longest timer gap 0 s · audio clock ran 0 of 0 s · ended by the match at 0 s." |
| 22 | 3 (`APP_DIR=`, `PARTS=update node tests/phone.mjs`) | notifyUpdate never called | caught (9 s) | update 2 page update, one Reload tap: no update banner within 8 s of the reload (waited 8 s) |
| 23 | 3 (`APP_DIR=`, `PARTS=update node tests/phone.mjs`) | !inMatch() removed from the update banner | caught (11 s) | update 3 no banner during a match: update banner on Live during a match |
| 24 | 3 (`APP_DIR=`, `PARTS=update node tests/phone.mjs`) | the worker ignores "skipWaiting" | caught (24 s) | update 4 new worker, new cache: one Reload tap didn't put the new worker in control and reload within 10 s (waited 10 s) |
| 25 | 3 (`APP_DIR=`, `PARTS=update node tests/phone.mjs`) | activate deletes nothing | caught (26 s) | update 4 new worker, new cache: caches are ["rota-a91e813e","rota-test0002"], expected only rota-test0002 |
| 26 | 3 (`APP_DIR=`, `PARTS=update node tests/phone.mjs`) | "dropChecks" ignored and PAGE_CHECK_MS 60000 | caught (31 s) | update 5 hung check, one tap: one Reload tap didn't give the new worker and a reload within 5 s (waited 5 s) |

**26 of 26 caught.** Two runs: once while building (same result) and once on the final code (this table).
**Re-run after the review 02-04 fixes** (same 26 replacements, all still match exactly once; script copied to `…\scratchpad\fix02\impl-breaks.mjs`, log `impl-breaks.log`): 26 of 26 caught, by the same checks as in the table (a few lines now list one more failing check, for example #9 also fails the new scenario "11b dropChecks, two checks"). 22 more breaks for the fixes (21 of `index.html`, 1 of `sw.js`), all caught, are listed in `02-04-code-review.md`, section "6. Decisions and fixes". Also, the pinned `beep()` test failed on a copy with the warning gain changed from 0.35 to 0.4 (run before the refactor), and the old `sw.js` (commit 51438e2) fails scenarios 9, 10 and 11 of `tests/sw.mjs`.

## 4. Test timings (this desktop)

| Run | Result | Time |
|---|---|---|
| `npm test` (`check.mjs` 3 runs, then `sw.mjs`) | all passed | 24 s (31 s while other runs used the CPU) |
| `RUNS=10 npm test` | all passed | 32 s |
| `node tests/sw.mjs` alone | all 15 scenarios passed | 0.1 s |
| `npm run check:phone` (layout, 6 sizes, then update) | no offenders | 75 s |
| update part alone (`PARTS=update`) | all 7 steps passed | 38–42 s |
| one Reload tap, hung page check, with `"dropChecks"` | new worker in control and reloaded | 1.1–1.3 s after the tap |
| the same without `"dropChecks"` (10-s limit alone) | new worker in control and reloaded | 11.1–11.2 s after the tap |
| `npm test` before this change (baseline) | all passed | 25 s |
| `npm run check:phone` before this change (baseline) | no offenders | 36 s |
| "Make lineups", 11 outfield, median in `npm test` | under 300 ms | 182–195 ms in the final runs; 270–300 ms in a separate 7-run comparison, same for the old and new page |


## 5. Left open / not verified

- **Nothing was run on a real phone.** Whether A, B or C play with the screen locked is exactly what the test is for (To do 2). iPhone Safari's abort behaviour for a worker's `fetch`, and whether "dropChecks" reaches the old worker there, are not measured; the race in `waitUntil` makes the 10-s limit hold either way.
- **Audio in headless Chrome is not heard**: A, B and C start, run and stop there, and B/C's tracks report `playing`; whether the tones sound right was checked only through the pinned patterns (A) and the WAV samples (B).
- **The lock-screen player** (Media Session) is only given a title and cleared at the end; its buttons are not handled (later idea, spec 03).
- **The speed check** ("Make lineups" < 300 ms median) sits at 270–300 ms on this machine with or without this change (measured old vs new `index.html`: 268–294 ms vs 277–279 ms). It failed once at 306 ms and once at 331 ms while other test runs were using the CPU; it passed in every run on an idle machine. Not changed.
- **The update part takes about 40 s** and uses port 8100 (`PORT` + 1); two runs at once would clash.
