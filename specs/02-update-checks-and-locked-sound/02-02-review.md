# 02-02 Review of the update-check, service-worker-test and locked-sound spec

**Reviewed:** `02-01-spec.md` against `sw.js` (61 lines), `index.html` (2,177 lines, `APP_VERSION` 2026.12.1), `tests/check.mjs`, `tests/phone.mjs`, `CLAUDE.md`, `PROJECT_NOTES.md`, commit `1ce9baf`.
**Date:** 2026-12-10
**How:** read all of the above; ran eight experiments in a scratch folder outside the repository (Node 24.21, jsdom 26.1, playwright-core 1.65.2 with headless Chrome, always on a temp copy of the app); checked platform claims against the bug trackers and documents listed under Sources. Nothing in the repository was changed except this file. Nothing was tested on a real phone.

Line numbers refer to the current `index.html` unless another file is named. "Measured" means I ran it; each gap says how sure I am.

## 1. Summary

The scope is right and almost every statement the spec makes about the existing code is true (section 4 lists them). It is not ready to hand over as written, for two reasons.

1. **Section 1 does not fix the problem it describes.** With the 10-second limit in the worker and nothing else, one Reload tap on a hung connection still ends on the old page with the banner still showing; it just takes 15 seconds instead of minutes (measured). The page's 3-second fallback reload is the cause. Two small page-side changes make one tap work in under 2 seconds (measured).
2. **The locked-screen test can give a wrong answer.** Test A can play its beeps after the phone is unlocked, and its result line reads "suspended" after a run where every beep was heard. The experiment is also too short and too uniform to answer the question spec 03 needs answered.

The rest are harness facts an implementer would trip over (the fake `vm` harness cannot run the install step as described, the "fake clock" does not move timers, jsdom has no usable `Audio`), update-flow steps that are wrong or cannot fail, and several places where other code takes the audio session away in the middle of a test.

Counts: 2 blockers, 9 major, 6 minor gaps; 12 improvements.

## 2. Gaps

### Blockers

**G1. The 10-second limit alone does not make the Reload tap work** (blocker; section 1)
- Problem: `reloadForUpdate()` posts `skipWaiting` and reloads the page after 3 s if nothing happened. That plain reload is a new page request to the old worker, which starts a second background check. The first check is cut at 10 s, the second one then runs its own 10 s, and the new worker activates only after both. When it does, `controllerchange` arrives in a page where `reloading` is `false`, so nothing reloads. The coach is left on the old page with "New version ready · Reload" still showing and has to tap again. The spec also has no test, in a real browser, that the limit does anything.
- Evidence: lines 2100–2110 and 2128. Measured on a temp copy with a server that never answers `index.html` and a worker waiting:
  - today's code: still waiting 14 s after the tap; one plain reload at 3 s; the worker activates only when the server answers; no reload follows; banner still shown.
  - the spec's limit, 3-s fallback: worker activates 13–16 s after the tap; the page is not reloaded; banner still shown; a second tap is needed.
  - limit plus a 12-s fallback: one tap, activation and reload about 10 s later, banner gone.
  - limit plus "drop the running checks on the tap" (below): activation within 0.5 s of the tap, page reloaded within 2 s.
  - Chromium's rule: `skipWaiting` skips the "no open pages" wait, not the wait for in-flight events (https://codereview.chromium.org/2119143002).
- Fix:
  1. `sw.js` keeps the `AbortController` of every running page check in a `Set`. The `message` handler gets a second message, `"dropChecks"`, that aborts them all.
  2. `reloadForUpdate()`: before `w.postMessage("skipWaiting")`, send `"dropChecks"` to `navigator.serviceWorker.controller` (guarded). It only works once the controlling worker is this release or newer, so keep the limit too.
  3. The fallback reload waits `PAGE_CHECK_MS + 2 s` (12 s), not 3 s, so it can never start a second check in front of the activation. Put the number next to a comment naming `PAGE_CHECK_MS` in `sw.js`.
  4. The banner reads "Updating…" from the tap until the reload (one tap, visible progress).
  5. `tests/sw.mjs`: `"dropChecks"` aborts a running check, its `waitUntil` promise resolves, nothing is stored, no message is sent; with no check running it does nothing.
  6. `tests/phone.mjs` gets a "hung check" step: the copy's server holds every `index.html` request while a flag is set; with a worker waiting, reload, tap Reload once, expect the new worker in control, exactly one reload and no banner within 5 s. Then the same with the `"dropChecks"` line removed from the copy's `index.html`: expect it within 14 s (this is the check of the limit itself).
- Confidence: high for Chrome (measured). Safari is not measured; the service-worker rule is the same in the standard.

**G2. Test A can report beeps that played after the unlock, and a failure after a run that worked** (blocker; 4.3, 4.6)
- Problem:
  1. An audio context that the phone stops at the lock stops its clock too. When it runs again on return, the oscillators still waiting play then, 20 s apart from where the clock stopped. A coach who unlocks at 45 s hears a round at about 62 s and reports "I heard the 60-second round".
  2. Where timers keep running in the background (Android, and probably iPhone since iOS 17.5, see G11) the 65-second end runs while the page is hidden. It calls `audioMatchMode(false)`, which suspends the context (line 1648). "`actx.state` when shown again" is then `suspended`, and the result line says "sound clock *suspended* on return" after a run where every round was heard.
  3. "page asleep 58 s" is built from `hiddenFor`. Hidden is not asleep: the timer may have run the whole time. `timerGap` is recorded but never shown.
- Evidence: Web Audio: `currentTime` does not advance while the context is not running (https://webaudio.github.io/web-audio-api/). iPhone contexts are interrupted in the background and resumed on return, not always reliably (https://bugs.webkit.org/show_bug.cgi?id=263627). Point 2 is from the code.
- Fix:
  1. Record what the audio clock did, not only its state at one moment: at the tap keep `actx.currentTime` and `Date.now()`; at the end or on return, **before any clean-up**, save `clockRan` = context seconds elapsed, next to the wall-clock seconds. Also log each `statechange` with its second.
  2. On return, if the context clock is more than 1 s behind the wall clock, stop every node still waiting at once and record "audio clock stopped for N s". Late beeps must never play.
  3. Same for Test B: if `audio.currentTime` is more than 2 s behind on return, stop the track and record it; log `pause`, `playing`, `ended`, `error` (with `error.code`) and their seconds.
  4. Result line shows both numbers: "screen off 3–58 s · timer's longest gap 2 s · audio clock ran 61 of 61 s".
  5. Page text: "Count only the beeps you hear while the screen is off. Unlock after the third round, or after 70 seconds."
  6. Deliberate break: "late beeps not stopped on return".
- Confidence: high for 2 and 3 (code); medium-high for 1 (standard and bug reports, not a device).

### Major

**G3. The harness as described cannot run `sw.js`'s install step, and cannot see its constants** (major; section 2)
- Problem: (a) Node's `Request` refuses relative addresses, so `new Request("./", {cache:"reload"})` at `sw.js:13` throws inside the fake. (b) `ASSETS_HASH`, `CACHE` and `FILES` are top-level `const`: they are not properties of the `vm` global, so scenario 1 cannot read them. (c) `sw.js` uses bare `caches`, `location`, `fetch`, `setTimeout`: `self` has to be the global object itself, not a property holding a second object.
- Evidence: measured in Node 24.21. `new Request("./index.html")` → `Failed to parse URL from ./index.html`; the install listener rejects with `Failed to parse URL from ./`; after `vm.runInContext`, `typeof sandbox.FILES` is `undefined` while `typeof sandbox.pageSWR` is `function`.
- Fix: `const sb = {…}; sb.self = sb; vm.createContext(sb)`. Give it a `Request` subclass that resolves strings against `location` (`new URL(input, location).href`). Read `FILES` and `ASSETS_HASH` from the source text with the regular expressions `check.mjs` already uses (lines 244, 259). The fake `fetch` resolves relative strings the same way. Good news measured in the same run: Node's `Request` keeps `cache` ("reload"), and `Response.text()` settles in three microtask turns, so after moving the fake time one `await new Promise(r => setImmediate(r))` is enough to let the code under test finish.
- Confidence: high (measured).

**G4. What the time limit guarantees is not pinned down, and one stated reason is not safe to rely on** (major; section 1, section 2 scenarios 9–10 and the breaks)
- Problem:
  1. The spec makes the abort do all the work. Whether a body read ends when the signal aborts is up to the platform. It does in Chrome and Node; an older Firefox returned an empty string instead of rejecting. The fake in scenario 10 only ends if the fake `fetch` errors the body stream on abort; a fake that does not would hang, and so would a browser that does not.
  2. "A failed `put` leaves the old copy (the Cache API writes atomically)" is not something to build on: MDN notes engines differ on when `put` settles relative to the body being written.
  3. If the abort lands between the two `put` calls, `./index.html` is new and `./` is old, and no message is sent. It is harmless (`pageSWR` only reads `./index.html`, `sw.js:32`), but the spec says "stores nothing".
  4. The deliberate break "storing before `text()` succeeds" cannot be seen by a fake cache that behaves like a real one (a real `put` reads the whole body first, so it would fail with the abort and store nothing).
- Evidence: measured in Node: abort after the headers → `clone().text()` and a later clone both reject with `AbortError`; abort after a clone was fully read → a further clone still reads. A `Response` over a stream that nobody errors never settles. MDN on abort and body reads (https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal), Chrome (https://developer.chrome.com/blog/abortable-fetch), Firefox bug (https://bugzilla.mozilla.org/show_bug.cgi?id=1349950), MDN on `put` timing (https://developer.mozilla.org/en-US/docs/Web/API/Cache/put).
- Fix: state the rule as "**the promise given to `waitUntil` settles within `PAGE_CHECK_MS`, whatever the platform does with the abort**", and build it so:
  - one timer; when it fires: `expired = true`, abort the fetch if the body has not been read yet, resolve a `limit` promise;
  - the check: `if(!res.ok) return null; text = await res.clone().text(); bodyRead = true; if(expired) return null;` then the two `put`s and `notifyUpdate` as today; the timer is cleared when the check ends either way;
  - `e.waitUntil(Promise.race([update, limit]))`.
  After the body is read the network is no longer involved, so nothing can be half-stored and no claim about `put` is needed. Do not use `AbortSignal.timeout()`: the fake timers cannot move it.
  - Harness: the fake `put` reads the body (`await res.arrayBuffer()`) before it replaces the entry and rejects if that fails; `match` returns a new `Response` each time (a second read of the same object throws "body used"). The fake `fetch` for scenario 10 has two forms: body errored on abort, and body that ignores the abort; both must end at 10 s with nothing stored.
  - Breaks: replace "storing before `text()` succeeds" with "the `expired` check removed" (stores and notifies after the limit when the body ignores the abort) and add "`waitUntil(update)` without the race" and "timer not cleared" (the fake timer list is not empty after a quick check).
- Confidence: high for the measurements; medium for Safari's abort behaviour, which is why the race matters.

**G5. The "fake clock" does not move timers, and the page's intervals are never forgotten** (major; 4.5, 4.6, 4.7)
- Problem: `openPage()` replaces only `Date.now` (`check.mjs:59`). `setTimeout` and `setInterval` are jsdom's real ones. A 65-second end made with `setTimeout`, or a 1-second `setInterval`, cannot be reached with "65 s of fake time"; the test would have to wait 65 real seconds. Also `page.step()` calls every function ever given to `setInterval` (`check.mjs:54–55, 103`), cleared or not, so a second interval's function keeps being called in every later `step()`.
- Evidence: the lines above. The existing alerts work under the fake clock only because `liveStep()` computes everything from `Date.now()`.
- Fix: no timer of its own. The lock test is a small state object (`method`, `startedAt`, events) and a `lockTestStep()` called at the top of `liveStep()`, which already runs every 500 ms on every tab (line 2172). It works from `Date.now() − startedAt`: it measures the gap since its last run, ends the test at 65 s, and returns at once when no test runs. Tests use `page.advance(ms); page.step()`. This also answers the battery question: nothing new runs outside the 65 seconds, and nothing extra inside them.
- Confidence: high.

**G6. Other code gives the phone's audio back in the middle of a test** (major; 4.3–4.5)
- Problem: `audioMatchMode(false)` sets the session to `"auto"` and suspends the context. It is called by Test sound 2.5 s after a tap (line 1681; the button sits directly above the new block, and there is a second one on Live, line 1744), by Sound alerts → Off (1740), by Make lineups (1330), by Reset clock (2048), by the full-time steps (1792–1793) and by `settleOldMatch()` (1588). Any of them ends Test A silently and may stop Test B's sound, and the result would say the phone did it.
  Two more: "Kick off during a test stops the test first" would call `audioMatchMode(false)` and suspend the context a moment before `setRunning()` takes `"playback"` and `audioUnlock()` resumes it, inside one tap on an iPhone. And Kick off is not the only way into a match: `+1'` makes `inMatch()` true through `adjustClock()` (1761–1768), as do a re-plan and Done.
- Fix:
  1. First line of `audioMatchMode`: `if(!on && lockTest) return;`. The test's own end clears `lockTest` first and then calls it.
  2. `lockTestStep()` ends the test as soon as `inMatch()` is true, without giving the session back when the match runs with sound on (the rule already in 4.5). `setRunning(true)` ends a running test before it does anything else, also without giving it back.
  3. The two Test sound buttons are disabled while a lock test runs.
  4. Tests: Test sound, Sound alerts Off and Make lineups during Test A leave the session `"playback"` and the nodes scheduled; `+1'` during a test ends it. Deliberate break: "Test sound gives the session back during a lock test".
- Confidence: high (code).

**G7. Update-flow steps that are wrong, or that cannot fail** (major; section 3)
- Problem and evidence (all measured on a temp copy, playwright-core 1.65.2, headless Chrome):
  1. Step 3, "expect the banner within 8 s **or** after one more reload (record which)". The banner appears 2 ms after the reset, because `updateReady` is already set and only `inMatch()` hid it (line 1833). After one more reload there is **no** banner: the page already is 9999.1.2. A test that accepts either outcome pins nothing.
  2. Step 3, "expect no update banner" passes just as well when the update was never noticed. Also `#banner` is not hidden on the Match tab during a match: it shows the clock (`banner clock | 00:06 · next change 5'`).
  3. Step 2, "and no banner" checked at once cannot fail: the worker re-sends its message 1.5 s and 4 s later (`sw.js:60`).
  4. Step 4, "the controller's `scriptURL` ends with `sw.js`" is true before and after. The appended newline in the manifest is never checked.
  5. Step 5: after the earlier steps a reload lands on the **Live** tab (a reload keeps the history, lines 2155–2166), where `#generate` is not visible; a click on it times out.
  6. Steps 1 and 2 hard-code `2026.12.2`; the next release breaks the test.
  7. There are no deliberate breaks for this part, and "try/finally" needs care: `phone.mjs` ends with `process.exit(1)`, which skips a pending `finally`.
- Fix:
  1. After Reset clock: banner with class `update` within 2 s, no reload, `#appVersion` still 9999.1.1. Then tap Reload → 9999.1.2.
  2. Before "no banner during a match", wait until the worker's cache holds the new page (`caches.open` → `match("./index.html")` → text contains `"9999.1.2"`); test the banner by class `update` or its text, on Live and on Match.
  3. Step 2: wait 5 s after the reload, then no `update` banner.
  4. Step 4: `caches.keys()` is exactly `["rota-test0002"]`, `registration.waiting` is `null`, the cached manifest's length equals the edited file's, and the page really reloaded (set `window.__mark` before the tap and wait for it to be gone).
  5. Step 5: tap the Match tab first; read the version with `textContent` (the panel is closed).
  6. Read the version out of the copy's `index.html` with a regular expression, replace with one, and fail if nothing was replaced.
  7. `APP_DIR=<folder>` makes the update part copy another folder, like `PAGE=`. Four breaks, each must fail: `notifyUpdate` never called; `!inMatch()` removed at line 1833; the worker ignores `"skipWaiting"`; `activate` deletes nothing. Delete the temp folder before the final `process.exit`.
  8. Use a polling loop for anything read with `await` inside the page. An `async` predicate given to `page.waitForFunction` returned at once in my run (it reported a waiting worker that was not there yet).
- Confidence: high (measured). The rest of the flow works as written: see section 4.

**G8. A page that is closed while the phone is locked leaves no trace** (major; 4.6)
- Problem: the result is saved "when the page is shown again (or at the end)". If the phone throws the page away while locked, it reloads on return and nothing was saved. "The page was killed" is one of the outcomes the experiment is for.
- Fix: at the tap, save `state.ui.lockTest[method] = {at, running:true, …}`. `lockTestStep()` saves a heartbeat second every 5 s. At page load, a record still marked `running` becomes "Test A, 14:03: the page was closed or reloaded about 23 s into the test". Test: seed a `running` record, open the page, read the line. Deliberate break: "start record not saved".
- Confidence: high that the case exists (PROJECT_NOTES already notes home-screen apps being dropped from memory); how often is unknown.

**G9. jsdom has none of what Test B's tests need, and the audio fake records too little** (major; 4.7)
- Problem and evidence (measured in jsdom 26.1): `new Audio().play()` returns `undefined`, not a promise, and reports "Not implemented: HTMLMediaElement.prototype.play" to the virtual console, which `openPage()` turns into a test failure (`check.mjs:40`); `pause()` does the same. `URL.createObjectURL` and `revokeObjectURL` are `undefined`. `Blob.prototype.arrayBuffer` is `undefined` (use `FileReader.readAsArrayBuffer`, which works). `MediaMetadata` and `navigator.mediaSession` are `undefined`. `openPage()` always defines `AudioContext` (`check.mjs:77`), so "hidden without Web Audio" cannot be tested. The fake oscillator has no `disconnect`, its `stop()` records nothing, gains are not recorded and `currentTime` is always 0 (`check.mjs:62–75`), so "Stop stops the nodes", "same gains as before" and G2's clock check have nothing to look at.
- Fix: list the additions to `openPage()` in the spec: an `audio: false` option (no `AudioContext`); a fake `Audio` class (`play()` resolves or rejects on a switch, `pause()`, `currentTime` the test can set, `addEventListener`, a way to fire `ended`/`pause`/`error`); `URL.createObjectURL` that keeps the blob and `revokeObjectURL` that records the call; a fake `mediaSession` and `MediaMetadata`; the oscillator records `{hz, type, start, stop}` and has `disconnect`; `createGain` records its ramp values; `currentTime` follows the fake clock while the state is `"running"`. In the app, guard `window.MediaMetadata` and `navigator.mediaSession`. For "`beep("change")` is unchanged", write the expected list (times, pitches, gains) from today's `PATTERNS` into the test before refactoring.
- Confidence: high (measured).

**G10. The WAV as specified sounds wrong, and its test can fail by chance** (major; 4.4, 4.7)
- Problem:
  1. A 2600 Hz square wave sampled at 8000 Hz is not a clean tone: 3.08 samples per cycle fold the harmonics down to a 200 Hz buzz at 34 % of the main tone, plus 600 Hz at 12 %. It will not sound like the real alert.
  2. A 2000 Hz square at 8000 Hz is exactly 4 samples per cycle, and two of the four fall on the zero crossings. Written the obvious way (`Math.sign(Math.sin(…))`) those samples are 0 or carry the sign of a rounding error: `sin` at 0.05 s is −1.1e-13. "The byte at 0.05 s is not silence" then depends on rounding noise.
  3. No type is given for the blob; Safari needs `audio/wav`. 8-bit unsigned is the less common WAV form.
  4. A tone at sample 0 is often cut while the phone's output starts.
- Evidence: measured (spectrum of one second of each wave; the `sin` value above). At 16 000 Hz the 2600 Hz square has nothing below 2 kHz above 5 %, and 2000 Hz is exactly 8 samples per cycle.
- Fix: 16 000 Hz, mono, 16-bit signed little-endian PCM: 65 s is 2,080,000 data bytes; building it took 3 ms. Square wave from the phase: `((k * hz / rate) % 1) < 0.5 ? +A : −A`, `k` counted from the start of the tone. First beep at 0.3 s (use the same 0.3 s in Test A so both tests sound alike). `new Blob([buffer], {type: "audio/wav"})`. Build it and call `play()` in the same turn of the tap handler: no `await` before `play()`. Tests: header (RIFF, WAVE, `fmt ` 16000 Hz, 1 channel, 16 bit, block align 2, data size 2,080,000); the largest absolute sample in 0.30–0.40 s and in 20.00–20.15 s is over 10,000; every sample in 9.9–10.1 s is 0. The break "data size off by one second" stays.
- Confidence: high for the maths. Medium that 8-bit would have played everywhere; 16-bit removes the question.

**G11. What the spec expects from an iPhone is out of date, and the result is too coarse to read** (major; 4.4 rationale, 4.6)
- Problem:
  1. "Web Audio may be suspended… (expected on iPhone)". WebKit changed this: an audio context with the `"playback"` session type may keep running in the background, is listed in Now Playing and obeys the lock screen's play/pause. The change landed in March 2024 and a reporter confirmed it on iOS 17.5. So Test A may well pass, it will show a lock-screen player too, and a tap there pauses it. Whether a context that is silent between beeps keeps the page alive is not documented.
  2. Home-screen apps on iOS 26.0 and 26.1 had bugs where Web Audio worked only on the first run and where `play()` on an `<audio>` element succeeded with no sound after reopening the app; one commenter found it fixed in 26.2 beta 3. A phone on those versions gives a false "doesn't work".
  3. The result has `ua: "iPhone"|"Android"|"other"`: it cannot tell these cases apart.
- Evidence: https://bugs.webkit.org/show_bug.cgi?id=261554 (fixed, commit 275558@main, pull request https://github.com/WebKit/WebKit/pull/17812); https://bugs.webkit.org/show_bug.cgi?id=291892; https://bugs.webkit.org/show_bug.cgi?id=295518.
- Fix: the record and the copied line carry the OS version read from the user agent ("iOS 18.5", "Android 14"), `APP_VERSION`, home-screen or browser, and whether `navigator.audioSession` exists. Set the Media Session title for Test A as well. The page asks "Did you hear the first beep?" and the notes say that without it the run says nothing about the lock. `PROJECT_NOTES.md`: update iOS first (26.2 or later on iOS 26), run each test in Safari and in the home-screen app, and treat "A works" as a possible result, not a surprise.
- Confidence: medium (bug trackers and one user report; no device).

### Minor

**G12. Details of the block left open** (minor; 4.1, 4.6)
- When it is redrawn: `renderSettings()` only runs on a settings change. Fix: a `renderLockTest()` called from `lockTestStep()` and from `liveStep()`'s draw step, writing only when the text or the disabled state changed (the lesson of 01-03 G19: don't rebuild a button every 500 ms).
- "Hidden on phones with no Web Audio" also hides Test B, which needs none. Fix: hide each button by what it needs.
- Sound alerts Off: say that both tests run anyway, like Test sound, and add "and the locked-screen test" to the rule in `CLAUDE.md`.
- `state.ui.lockTest`: the record has `method` and 4.7 reads `lockTest.A`. Say `{A:{…}, B:{…}}`, and add the migration line `if(!state.ui.lockTest) state.ui.lockTest = {};` after line 539. Restore, Reset squad and Backup leave `state.ui` alone (lines 1493–1495, 1393–1398, 1416): confirmed.
- Confidence: high.

**G13. Stop and the end of a test** (minor; 4.3–4.5)
- Send every Test A oscillator through one extra gain node; Stop disconnects that one node. It avoids `stop()` on nodes already told to stop, which older Safari may refuse (wrap any `stop()` in `try`).
- At the end clear `navigator.mediaSession.metadata` and set `playbackState = "none"`, so the lock screen does not keep a dead player.
- If the 65-second end comes while the page is hidden: stop the sound and give the session back then, but keep the record open until the page is shown, so "screen off … s" is the real figure.
- Confidence: medium (the `stop()` point is from memory of old WebKit behaviour).

**G14. The lock-screen player of Test B (and of Test A, see G11)** (minor; 4.4)
- Risks: (a) a play/pause button and a scrubber on the lock screen: one touch pauses or moves the track, and the beeps stop or shift; (b) `"playback"` pauses the coach's music or podcast and takes over Bluetooth earphones, a speaker or the car, so the beeps play there and the coach hears nothing from the phone; (c) a call, an alarm or a voice message interrupts the track, and iPhone does not always resume it; an Apple forum thread reports a home-screen app's audio that cannot restart from the lock screen after about 30 s of pause; (d) a player card that stays after the test.
- Fix for the test: page text "No earphones or Bluetooth speaker. Don't touch the player on the lock screen."; the event log of G2 shows a pause and its second; clean up as in G13.
- For spec 03: a whole-match track means this player is on the lock screen for 50 minutes, so (a) and (c) become the main risk. Decide there, not here.
- Evidence: https://developer.apple.com/forums/thread/762582 (seen only as a search summary; the page did not load).
- Confidence: medium.

**G15. The limit on a slow connection** (minor; section 1)
- `index.html` is 126,579 bytes, 39,075 gzipped. A changed page that needs more than 10 s to download (under about 31 kbit/s) is cut every time and never arrives on that connection; today it would arrive after a minute. Releases that change `sw.js` or the hash still arrive through the install step, which has no limit.
- Fix: accept it, and say so in `CLAUDE.md` next to `PAGE_CHECK_MS`. With G1's `"dropChecks"` the limit is only a backstop, so 20 s would also be fine.
- Confidence: high for the sizes; the speed threshold is arithmetic.

**G16. This release itself takes a path the update test does not cover** (minor; section 3)
- 2026.12.2 changes `sw.js` and keeps `ASSETS_HASH`. That installs a new worker into the **same** cache. Step 4 only covers a new cache name.
- Evidence: measured on a temp copy (new version in `index.html`, one new line in `sw.js`, same hash): banner 31 ms after the reload from the page message, worker waiting within 3 s, one Reload tap → new page, new worker, `rota-a91e813e` with all 11 files, no banner after. It works.
- Fix: add it as step 4a (edit a comment in the copy's `sw.js`, same hash; expect one tap to give the new worker and 11 cached files).
- Confidence: high for Chrome.

**G17. Small things** (minor)
- 4.7 "both buttons ≥ the existing button style" cannot be checked in jsdom (no layout). `tests/phone.mjs` does it, but it only ever sees the idle block. Fix: in `phone.mjs`, tap Test A, run the layout check with "Test running… [Stop]" showing, tap Stop, check again with a result line (the long line must wrap at 320 px).
- 4.2/4.4: Test B's "about 60 %" makes its first beep louder than Test A's (`warn` is 0.35 in `PATTERNS`, line 1652). Use the pattern's own gains.
- Section 2, scenario 14: the `put` there is not awaited (`sw.js:27`); flush before checking what was stored.
- Section 1 says the stored-copy case gets the limit "when there **is** a stored copy"; the first-open case then keeps a `respondWith` open without limit. Fine, but say it is deliberate in the code comment.

## 3. Improvements

| # | Change | Why | Cost | Recommendation |
|---|---|---|---|---|
| I1 | Rounds that can be told apart: 20 s = one triple beep, 40 s = two triples, 60 s = three | With three equal rounds, a coach who hears one cannot say which, or whether it was late. With G2 this makes the ears a real measurement | A loop count in the schedule and in the WAV | Do now |
| I2 | A third test, **C: silent track + live beeps**: play a silent 65-s track; the page's own step (not the audio clock, not the track) plays the rounds through Web Audio when their second comes | This is the design spec 03 would want most: if a playing track keeps the page's timers alive, the real alerts work locked with today's logic (pause, ±1', Done, re-plans), and no whole-match track is needed. The result line already shows the timer gap | One more button; reuses the WAV builder with no tones | Do now |
| I3 | Don't offer "A and B at once" as a shortcut | A playing track can keep Web Audio alive, so a combined run says nothing about A alone. C is that combination, asked on purpose | None | Skip the shortcut; do I2 |
| I4 | A long run for a method that passed: 6 minutes, rounds at 1:00, 3:00 and 5:30 | Real alerts are 5–8 minutes apart. Chrome's background limits change at 5 minutes, and a phone may suspend an app later than 65 s. A method that passes 65 s can still fail a match | A "Long (6 min)" switch; the track is 11.5 MB at 16 kHz/16-bit, so use 8-bit or 8 kHz **sine** tones for the long one | Do now |
| I5 | Keep B's track one-shot, not looping | The beeps must sit at fixed seconds; a loop adds a wrap point and answers nothing. A looping silent track is what 03 would use as keep-alive; I2 tests the idea without the loop | None | Skip looping |
| I6 | Put the block in its own closed `<details>` ("Sound with the screen locked (test)") | Match settings stay short for the coach; the block goes away with spec 03 | A wrapper; `phone.mjs` opens it | Do now |
| I7 | Test A2: audio clock plus a constant tone too quiet to hear | If A fails only because the context is silent between beeps, this would pass, with no track and no lock-screen scrubber. I could not confirm that silence matters | One oscillator, one button | Later, only if A fails and C passes |
| I8 | In Test B, set no-op Media Session handlers for pause and seek and record whether they were called | Would show whether the lock-screen buttons can be made harmless for 03. It also changes what B measures | A few lines | Later |
| I9 | `registerWorker()` also watches `reg.installing` when `register()` resolves | Lines 2116–2119 handle a waiting worker and later `updatefound` events; a worker already installing at that moment gets no listener, so no banner. Not seen in Chrome (its check comes later) | Two lines | Do now |
| I10 | Result line says what to do next ("Now lock again and run Test B") and Copy sends all lines with the versions | Fewer messages between owner and coach | Text only | Do now |
| I11 | Keep `PAGE_CHECK_MS` at 10 s | See G15: with `"dropChecks"` either 10 or 20 works | None | Skip changing it |
| I12 | Time limit on the other-file branch (`sw.js:26–27`) | A cache miss there also keeps an event open, but every file the page uses is stored at install | Small | Skip |

## 4. Confirmed OK

- **The spec's statements about the code are true:** `pageSWR` returns the stored page and keeps the check alive with `e.waitUntil(update)` (`sw.js:30–46`); the 3-second fallback reload (line 2104); `notifyUpdate` sends to the loading page and to all windows, again at 1.5 s and 4 s, once per client (`sw.js:52–61`); install with `cache:"reload"`, activate deleting only other `rota-…` caches then `clients.claim()`, `"skipWaiting"` message, `isPage`, `ignoreSearch`, the 503 text (`sw.js:12–28, 44`); `PAGE=` (`check.mjs:20`) and the `ASSETS_HASH` check (`check.mjs:243–260`); `audioMatchMode`, `audioUnlock` (resolves `true`/`false`), `beep`, `PATTERNS.warn`/`.change` at 2000/2600 Hz square, Test sound's give-back rule (lines 1635–1683); `inMatch()` (1561); `ask()` (1270); the copy helper `copyOut` (1222); `state.ui` (539); the settings panel is open in `phone.mjs`'s Match check (`phone.mjs:111`).
- **A hung check does hold up a waiting worker:** measured in Chrome, today's code: still waiting 14 s after the tap, activated as soon as the server answered.
- **Abort reaches the body read and its clones** in Node 24 (measured) and by Chrome's and MDN's description.
- **The update flow works as written** in headless Chrome apart from G7: controller set 0.7 s after the first load without a reload; banner 50 ms after the reload; Reload tap → new version in 2.4 s; no banner in the 5 s after; during a match the page resumes on Live with no update banner while the worker's cache already holds the new page; worker banner 1.6 s after the reload; tap → reload in 1.2 s with only `rota-test0002` left; offline reload shows the new version and makes lineups with no console error.
- **`context.setOffline(true)` does reach the worker's own requests** with playwright-core 1.65.2: a cache-miss request through the worker failed and the server saw nothing.
- **Sizes and maths:** 65 s × 8000 Hz × 1 byte = 520,000 bytes as stated; a 2000 Hz square at 8000 Hz is clean (the fault is 2600 Hz and the way of sampling, G10).
- **Battery:** the 1-second timer would run for 65 s only; with G5 there is no new timer at all.
- **`npm test` wiring:** Node 24 has `fetch`, `Request`, `Response`, `Headers`, `AbortController` as globals; no new dependency is needed for `tests/sw.mjs`.

## 5. Verdict

Not ready to implement as written; ready after one revision. Fix the two blockers in the spec first: G1 (add `"dropChecks"`, the longer fallback and the hung-check step, otherwise To do 4 ships without fixing the coach's problem) and G2 (measure the audio clock and cut late beeps, otherwise the experiment can report the wrong result). G3, G5 and G9 are needed so the implementer is not stopped by the harness; G4, G6, G7, G8, G10 and G11 are each a few lines of spec. Of the improvements, I1, I2 and I4 change what the experiment can tell us and are worth their cost now; the experiment as specified would most likely need a second round on the phones without them. No change of approach, no new dependency, no backend.

## Sources

- Chromium, `skipWaiting` still waits for in-flight events: https://codereview.chromium.org/2119143002
- MDN, `AbortSignal` (abort after `fetch()` resolved rejects the body read): https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal
- Chrome, abortable fetch (abort covers request and response): https://developer.chrome.com/blog/abortable-fetch
- Firefox 1349950 (body read once returned an empty string after abort): https://bugzilla.mozilla.org/show_bug.cgi?id=1349950
- MDN, `Cache.put` (engines differ on when it settles): https://developer.mozilla.org/en-US/docs/Web/API/Cache/put
- Web Audio API (context states and `currentTime`): https://webaudio.github.io/web-audio-api/
- WebKit 261554 and pull request 17812 (audio context with `"playback"` keeps running in the background, Now Playing, remote commands): https://bugs.webkit.org/show_bug.cgi?id=261554, https://github.com/WebKit/WebKit/pull/17812
- WebKit 263627 (context not always resumed on return): https://bugs.webkit.org/show_bug.cgi?id=263627
- WebKit 291892 (Web Audio silent in a home-screen app after returning; iOS 26 reports): https://bugs.webkit.org/show_bug.cgi?id=291892
- WebKit 295518 (iOS 26: `<audio>` silent after reopening a home-screen app): https://bugs.webkit.org/show_bug.cgi?id=295518
- WebKit 198277 (older: audio stopped when a home-screen app left the foreground): https://bugs.webkit.org/show_bug.cgi?id=198277
- Apple Developer Forums, audio on the lock screen in a home-screen app: https://developer.apple.com/forums/thread/762582
- Chrome, background tabs and the audible-audio exemption: https://developer.chrome.com/blog/background_tabs
- web.dev, Media Session (handlers replace the default play/pause): https://web.dev/articles/media-session

Not verified on a device: every iPhone and Android statement above comes from bug reports and documents. The service-worker measurements are from desktop headless Chrome only; Safari was not run. The experiments' scripts were kept outside the repository and are not part of this change.
