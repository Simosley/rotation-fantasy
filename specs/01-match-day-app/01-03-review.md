# 01-03 Review of the match-day phone app spec

**Reviewed:** `01-01-spec.md`, `01-02-implementation-spec.md` against `index.html` (1,440 lines, commit `6d1c1ed`), `tests/check.mjs`, `CLAUDE.md`, `PROJECT_NOTES.md`.
**Date:** 2026-12-09
**How:** read all of the above in full; ran `npm test` (passes, 11 outfield = 246 ms); ran two jsdom 26.1 experiments in a scratch folder outside the repo; checked platform claims against the specs and bug trackers listed under Sources. Nothing in the repository was changed except this file.

Line numbers refer to the current `index.html` unless another file is named.

## 1. Summary

The scope is right and the spec matches the code's structure well (function names, state fields, the settings handler and the four-edit rule are all accurate). It is not ready to hand over as written: the audio design has two faults that would make the headline feature (beeps on iPhone, and after a reload) silently fail, and the alert bookkeeping counts beeps that never sounded. There are also several stuck or wrong states in the alert logic (full time, re-plan in the first minute of a shift, clock moved back), a back-button design that fails in the resume-on-Live case, a manifest `id` and a cache clean-up that are wrong for a shared `github.io` origin, and a test plan that crashes the page at load in jsdom unless more stubs are added. All have small, concrete fixes, listed below. None of it needs a change of approach or a backend.

Counts: 2 blockers, 12 major, 16 minor gaps; 13 improvements.

## 2. Gaps

### Blockers

**G1. Beeps are dropped whenever the audio context is not yet "running", and the alert is still counted as played** (blocker; 3.3, 3.4, 3.6)
- What's wrong: `beep()` returns `false` if `actx.state !== "running"`. A new `AudioContext` is always `"suspended"` synchronously after construction, and `resume()` is asynchronous, so:
  - `#testSound` (`audioUnlock()` then `beep("change")` in the same handler) is silent on the first tap in every browser. The coach's volume check, the one thing this button is for, fails.
  - After the phone was locked or the app was in the background, iOS leaves the context `"interrupted"`/`"suspended"`. On `visibilitychange` the spec calls `actx.resume()` and then `liveStep()` straight away, so the "change came due while locked" beep (F6) is skipped.
  - After a reload `actx` is `null` until the first tap.
  - In all three cases `liveStep()` ignores the return value and still does `alertCount++`, `alertLast = now`, `htBeeped = true`. Timeline: reload at 10:02 with a change due at 10', no tap for two minutes: four silent "rounds" are counted, `alertCount` is 4, and when the coach finally taps, no beep ever plays for that change. Half-time and full-time beeps are lost the same way.
- Evidence: Web Audio spec, constructor sets the control-thread state to `suspended` and the change to `running` is queued (https://webaudio.github.io/web-audio-api/); MDN on iOS `"interrupted"` after backgrounding or screen off (https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/state); WebKit reports of contexts that stay interrupted (https://bugs.webkit.org/show_bug.cgi?id=273511, https://bugs.webkit.org/show_bug.cgi?id=276016).
- Fix to put in the spec:
  1. `audioUnlock()` returns the `resume()` promise. `beep(kind, force)` schedules immediately if running; otherwise it calls `actx.resume().then(play)` and plays only if less than about 1.5 s have passed (no stale beeps minutes later). It returns `true` only when the sound was actually scheduled.
  2. `#testSound`: `audioUnlock().then(() => beep("change", true))` (`force` so it also plays with Sound alerts Off, or disable the button when Off).
  3. In `liveStep()` a round counts as delivered only if `beep()` returned `true`, or sound is Off, or Web Audio does not exist. If not delivered, leave `alertCount`, `alertLast`, `warnedAt`, `htBeeped`, `ftBeeped` untouched and try again on the next tick (no `save()` in that case).
  4. The unlock handler (G2) calls `liveStep()` once `resume()` resolves, so a pending alert sounds on the first tap.
  5. If `resume()` rejects or the state is still not `"running"` after a tap, close the context and create a new one (the usual way out of the stuck iOS state).

**G2. The "first tap anywhere" unlock uses `pointerdown`, which does not count as a user gesture for touch** (blocker; 3.3, 3.6)
- What's wrong: on a phone, `pointerdown` with `pointerType` "touch" is not an activation-triggering event, so `actx.resume()` and creating the context inside that listener are blocked. After a reload or a return from the lock screen, sound never unlocks unless the coach happens to tap Kick off/Resume or Test sound. `navigator.vibrate` on Android has the same requirement.
- Evidence: HTML standard, "activation triggering input event" is `keydown`, `mousedown`, `pointerdown` only when `pointerType` is "mouse", `pointerup` when it is not "mouse", and `touchend` (https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event).
- Fix: listen on `document` for `click` (plus `touchend` and `keydown`), capture phase, passive. Skip the work when `actx` is already running and the wake lock is held. Keep the `#lvGo` and `#testSound` unlock points. Note that jsdom has no `PointerEvent`, so `click` is also easier to test.

### Major

**G3. The test plan crashes the page at load in jsdom** (major; section 4 items 2, 9, 10; 3.11, 3.15)
- What's wrong: the spec adds init-time calls that jsdom does not have. Measured in jsdom 26.1 inside `beforeParse`: `matchMedia`, `TextEncoder`, `TextDecoder`, `document.execCommand`, `navigator.clipboard`, `navigator.share`, `navigator.vibrate`, `AudioContext`, `navigator.serviceWorker`, `navigator.storage`, `PointerEvent`, `caches`, `fetch` are all `undefined`; `navigator.platform` is `""` and `maxTouchPoints` is `undefined`. `tests/check.mjs` line 25 assigns `w.matchMedia` only after the constructor has already run the page script. I patched a copy of the page to call `matchMedia("(display-mode: standalone)")` at the end of init (as 3.11 requires): the script died with `ReferenceError: matchMedia is not defined`, init did not finish, and the harness' `error` listener (line 28, also attached too late) recorded nothing. Moving the stub to `beforeParse` fixed it.
- Fix: in section 4 item 2, list the `beforeParse` stubs in full: `matchMedia`, `scrollIntoView`, `scrollTo`, `requestAnimationFrame`, the `error` listener, `TextEncoder`/`TextDecoder` (Node's work across realms; I round-tripped a Cyrillic name), plus the audio, clipboard, share, vibrate and `execCommand` stubs already named. In the app, guard every optional API (`window.matchMedia &&`, `navigator.storage &&`, `"serviceWorker" in navigator`). Add a check that init completed (for example `#generate` has its handler and no `jsdomError` was reported through a `VirtualConsole`).

**G4. The manual-copy box sits inside the Squad tab, so it is invisible from the Match tab** (major; 3.14, 3.15)
- What's wrong: `#restoreBox` is "placed under the squad panel" and reused by `manualCopy(text)`. Copy and Share are on the Match tab, where `#tab-squad` is `hidden`, so the fallback the copy fix depends on never appears. Test 11 ("manual-copy box is visible") would pass if it only checks the box's own `hidden` attribute.
- Fix: make it a modal overlay outside `<main>`, built like `.ask-back` (lines 218–222, 382–387), used for both Restore and manual copy. Test 11 must check that no ancestor is hidden.

**G5. Manifest `"id": "./"` resolves to the origin root, not the app folder** (major; 3.9)
- What's wrong: `id` is resolved against the origin of `start_url`, so `"./"` becomes `https://simosley.github.io/`. Every project site of the same account that does the same gets the same app identity, and the id cannot be changed later without the installed app becoming a different app.
- Evidence: W3C manifest, "Let base origin be manifest["start_url"]'s origin … parsing json["id"] with base origin as the base URL"; `"../foo"`, `"foo"`, `"/foo"`, `"./foo"` all resolve to the same identifier (https://www.w3.org/TR/appmanifest/#id-member).
- Fix: `"id": "/rotation-fantasy/"` (or leave `id` out; it then defaults to `start_url`). Add it to the static manifest test.

**G6. The service worker deletes and reads caches that belong to other sites on the same origin** (major; 3.8)
- What's wrong: Cache Storage is per origin, and the origin is `https://simosley.github.io`, shared by all of the account's Pages sites. `activate` deletes every cache whose name is not `CACHE`; `caches.match(req)` searches every cache on the origin.
- Evidence: MDN, "An origin can have multiple, named `Cache` objects" (https://developer.mozilla.org/en-US/docs/Web/API/Cache): named caches belong to the origin, not to a service worker's scope.
- Fix: delete only names that start with `rota-` and are not `CACHE`; replace `caches.match(...)` with `caches.open(CACHE).then(c => c.match(req, {ignoreSearch:true}))`.

**G7. Back does not close a dialog when there is no earlier in-app history entry, which is exactly the resume-on-Live case** (major; 3.7)
- What's wrong: the design closes the dialog inside `popstate` and pushes the entry back. `popstate` only fires if there is an earlier entry in the same page. After a mid-match resume, `showTab("live", {replace:true})` makes Live the first entry; opening the Injury picker and pressing Back leaves the app. The same happens for the "live match in progress" confirmation on a freshly opened Match tab. Also, a `pushState` made inside `popstate` has no user gesture, which Chrome marks as skippable, so a second Back straight after can skip the app's entries.
- Evidence: Chromium history manipulation intervention (https://chromium.googlesource.com/chromium/src/+/main/docs/history_manipulation_intervention.md).
- Fix: opening `ask()`, the picker or the restore/copy box pushes one history entry (`{tab, modal:true}`, skipped if one is already there); closing it from the UI calls `history.back()`. The `popstate` handler becomes: close anything open (resolving `ask` with `false`), then `showTab(e.state.tab || "match", {fromPop:true})`. See I3 for the matching tab rule. Test 9 should use `history.back()` rather than a hand-made `popstate` event: it works in jsdom and fires asynchronously (measured), and it tests the real stack.

**G8. "Change now" gets stuck after full time and while paused** (major; 3.4, 3.5)
- What's wrong: at full time `shiftAt()` (lines 1215–1218) returns the last shift. If the coach did not tap Done on the last change (a 9-outfield plan brings two players on at 45'), `dueChange()` stays ≥ 0 for ever. Off the Live tab the yellow "Change now · Open Live" banner then shows until a new plan is made, and because it has priority it also hides "New version ready". The same happens if the match is paused and abandoned.
- Fix: `dueChange()` returns −1 when `el >= end − 0.5`. The change banner shows only while `lv.running`. Add a test: run to full time without Done, switch to Match, banner hidden.

**G9. A re-plan in the first minute of a shift produces a change the card never shows** (major; 3.1, 3.4)
- What's wrong: the spec says keying by start minute "survives re-plans that split shifts". True when the shift is split (`B > cur.start`). But `B = Math.max(tMin, cur.start)` (line 1353), so an injury at 10:40 gives `B = 10`, no split (lines 1361–1365), and the 10'–15' shift is re-planned under the same start minute. If the coach already tapped Done at 10:05, `ackAt = 10`, so `ackAt < start` is false and the replacement is never shown as "Change now" and never beeps. Only the 2.2 s toast tells the coach.
- Fix: at the end of `replan()`, when `onPitch`, set `lv.ackAt = B − 1` and `lv.alertAt = −1` before `liveStep()`. Add a test: Done at 10:05, injury to an on-pitch player at 10:40, expect class `now`, the replacement's name on the card and one beep round.

**G10. Restore accepts player ids that are written unescaped into HTML** (major; 3.15)
- What's wrong: names and numbers go through `esc()`, ids do not: `data-att="${p.id}"` (876), `data-start` (893), `data-gk` (905), `<option value>` (909, 913), `data-id`/`data-del` (1120, 1124), `data-pick` (1407), and a selector built from the id (1163). The spec validates only "a string id (unique)". A crafted backup line pasted from a chat can inject markup.
- Fix: accept ids matching `/^[A-Za-z0-9_-]{1,32}$/` only; rebuild each player from known keys (`id, num, name, pos, alt, pr`), dropping everything else; cap the squad at 40 players and the pasted text at about 100 KB; reject `o.v !== 1` with "This backup was made by a newer version of the app".

**G11. The iPhone home-screen app needs its own first launch with signal** (major; 01-01 F2, 01-02 section 6 step 4)
- What's wrong: F2 says "the first visit needs signal; from then on the app works offline", and step 4 says "open the link once with signal, then install". On iOS the installed app's storage is separate from Safari's, and sources disagree on whether the service worker cache is shared (reports of both, depending on the iOS version). If it is not, the app installed at home opens blank at the pitch.
- Evidence: firt.dev lists "Storage shared with Browser" as not supported (https://firt.dev/notes/pwa-ios/); WebKit bugs 190269 and 181849 (https://bugs.webkit.org/show_bug.cgi?id=190269, https://bugs.webkit.org/show_bug.cgi?id=181849).
- Fix: step 4 becomes "install, then open the installed app once with signal, set up the squad there, then test in airplane mode". Add the airplane-mode test from the home-screen icon to the acceptance criteria. The iPhone install hint should say the squad saved in Safari does not move across by itself (use Back up squad).

**G12. Nothing tells the coach when the screen cannot be kept awake, and alerts stop completely when the phone locks** (major; 01-01 F5/F6, 3.4, 3.6)
- What's wrong: alerts are gated on `!document.hidden`, and a locked phone runs no script anyway. As a home-screen app before iOS 18.4 there is no wake lock (`CLAUDE.md` gotcha), so the screen locks after the phone's auto-lock time and every alert is missed without any sign. A request can also fail for battery saver. `keepAwake()` swallows the error (lines 1230–1235).
- Fix: `keepAwake()` records the outcome; while the clock runs and no lock is held, show one line under the clock: "This phone may lock its screen. Set Auto-Lock to Never for the match." Always show, on first Kick off, "Keep this screen open: alerts stop when the phone is locked." Also fix the race: two calls before the first `await` resolves both pass `!wakeLock` and the first lock is never released; keep the pending promise and reuse it (the spec's "already guards against a second lock" is not true for overlapping calls).

**G13. The Sound setting goes through the shared settings handler, which marks the plan out of date** (major; 3.2)
- What's wrong: the handler at lines 1186–1192 ends with `markStale(); renderSettings(); renderStarters(); renderResults(false)`. Switching sound Off mid-match would show "Players or settings changed since these lineups were made" and redraw the results. The coach also has to leave Live and open a collapsed settings panel to mute.
- Fix: keep `sound` in the rebuilt `state.settings` (the four-edit rule), but give `#setSound` its own listener that sets `state.settings.sound`, calls `save()` and nothing else, and leave it out of the shared selector list. See I2 for a mute button on Live.

**G14. Missing tests for the timelines most likely to regress, and audio stubs that hide G1** (major; section 4)
- What's wrong: the `AudioContext` stub is not specified; if it starts in `"running"`, tests pass while real phones stay silent. No test covers G8, G9, G15, reload during an alert, or half-time while the context is suspended.
- Fix: the stub starts `"suspended"`, becomes `"running"` only after `resume()` resolves, records `{hz, start}` per oscillator (so `warn`, `change` and `half` can be told apart), and has a switch to make `resume()` stay pending. Add tests: Test sound plays on the first click; a round is not counted while suspended and plays after the next click; plus the cases named in G8, G9, G15 and G16.

### Minor

**G15. Moving the clock back re-alerts an older change** (minor; 3.4). A coach who never taps Done: 5' change un-acknowledged, change at 10:00 beeps, then −1' at 10:05 puts the clock at 9:05, `dueChange()` returns the 5' shift, `alertAt` changes and three beeps play for a five-minute-old change. Also `ackAt < start` means a Done on a later change (after jumping forward with +1') suppresses every earlier one. Fix: when the alert moves to a newer change, set `ackAt = max(ackAt, previous alertAt)`; when `adjustClock` moves the clock back before `ackAt`, leave it (as specified) but document that "Reset clock" clears it.

**G16. A match left unfinished hijacks every later launch** (minor; 3.6). `midMatch` is true for any paused clock between 0 and full time, with no time limit; a clock left running overnight opens Live and fires the half-time toast and beep. Fix: add `lv.touchedAt = Date.now()` on every clock action; if it is more than 3 hours old at load, settle the clock silently (pause at half-time or full time, no toast, no beep) and open Match.

**G17. `runGenerate` order is described wrongly** (minor; 3.13). "generate() must still run after the live-match confirmation (as today)": today `generate()` runs first (line 1107) and the confirmation second (line 1109), and the "not enough players" error comes out of `generate()`. Fix: state the order: keeper check, pool-size check (`rotationPool().length < K`, cheap), confirmation, Working…, `generate()`, error handling that leaves `state.live` alone, commit.

**G18. The flash is unreadable half the time in dark mode** (minor; 3.5). `.lv-next.now` forces dark text `#11231A` (lines 200–201); the flash alternates with `--brand-soft`, which is `#173A26` in dark mode (lines 26, 34). Fix: flash between `--star` and a lighter yellow, or keep the background yellow and flash a thick border.

**G19. Banner details** (minor; 3.5). (a) "`position:sticky` under the header" needs the header's height, which varies because `.top-in` wraps (line 49); put `#banner` inside `<header class="top">`. (b) When half-time arrives off the Live tab the only sign is a 2.2 s toast; add a "Half-time · see changes" banner state. (c) `renderBanner()` and the `#lvNext` rewrite at line 1304 run every 500 ms and replace the Done button each time; with a mouse the click is lost if the node is replaced between press and release. Write `innerHTML` only when the string changed.

**G20. `liveStep()` uses a stale `el` after the auto-pause** (minor; 3.4). After pausing at half-time, steps 2 and 3 still use the pre-pause time. It is harmless only because both are gated on `running`. Fix: recompute `el` after step 1.

**G21. Repeats and the next warning can overlap; "Change now" hides the next change for the whole shift** (minor; 3.4, 3.5). With 2-minute shifts (Fixed mode allows it, line 1188) the third repeat at +90 s lands on the next 30-second warning. An un-acknowledged card flashes for the full shift and the "Next change in mm:ss" countdown is never shown. Fix: no repeats inside the last 40 s of a shift; after the last repeat stop flashing and add a second line "Next change at 15' · in 03:10".

**G22. Update flow gaps** (minor; 3.8). (a) "bump `CACHE` when `FILES` changes" must also say "or when any cached file other than `index.html` changes" (icons, fonts and the manifest are cache-first for ever). (b) `register().then(...)` has no `.catch`; a try/catch does not catch a rejected promise. (c) The Reload handler needs `reg` outside the `.then`, and a 3 s fallback `location.reload()` in case `controllerchange` never fires. (d) An app resumed from the background does not navigate, so nothing checks for updates; on `visibilitychange` to visible (clock not running, at most every 30 minutes) call `reg.update()` and `fetch("./index.html")`, which the worker already treats as a page and revalidates. (e) The `update-ready` message can be sent before the new page is a reachable client; the result is only "no banner this time", so note it rather than fix it. (f) Precache with `new Request(u, {cache:"reload"})` so GitHub's 10-minute HTTP cache cannot put an old copy in a new cache. (g) Use `fetch("./index.html", {cache:"no-cache"})` instead of re-using the navigation request.
- Evidence for (f): https://jakearchibald.com/2016/caching-best-practices/ (GitHub Pages serves with a 10-minute max-age).

**G23. Restore details** (minor; 3.15). (a) `num` is a number in the default squad but a string after any edit (line 1137) and `""` for a new player (line 1161); say "number, or a string of up to 3 digits, or empty; kept as it is", otherwise the deep-equal in test 10 fails for an edited squad. (b) "Clamp exactly like the settings change handler, etc." needs a shared `normalizeSettings(o)` used by both, with `formation` in `FORMATIONS` (a bad value crashes `renderResults`), `mode`, `maxSw`, `style`, `diffHalf`, `sound` checked. (c) Use `new TextDecoder("utf-8", {fatal:true})`. (d) Say what happens during a live match: confirm with "A match is in progress…" or block. (e) Toast text differs by route: "Backup copied…" is wrong after the share sheet.

**G24. Install hint details** (minor; 3.11). The "Chrome menu ⋮" text would show on desktop Firefox and Safari and on Samsung Internet; show it only when the user agent is Android Chrome, and show nothing otherwise. `prompt()` can be used once per event: clear the stored event afterwards. iPhone wording should be "In Safari: Share → Add to Home Screen" since in-app browsers may not offer it.

**G25. `navigator.audioSession.type = "playback"` pauses other audio on the phone** (minor; 3.3). MDN: "an exclusive type that will pause other playback audio on the device". It is the right type for beating the silent switch (the default for Web Audio is ambient, which the switch mutes; WebKit engineer: settable "since iOS 17"). Fix: set it only when a match starts, and at full time or Reset clock call `actx.suspend()` and set the type back to `"auto"`. Correct the comment if needed after a device test.
- Evidence: https://developer.mozilla.org/en-US/docs/Web/API/AudioSession/type, https://bugs.webkit.org/show_bug.cgi?id=237322 (comment 6).

**G26. Small contradictions between the two files** (minor). (a) The silent-switch hint is "under the clock" in 01-01 F5 and "under the settings grid" in 3.2; and it should show only when `navigator.audioSession` is missing, as 01-01 says. (b) `isIOS()` and `currentTab()` are used but not defined. (c) Long names: "smaller font" in 01-01 F7, no font change in 3.12. (d) `"orientation": "portrait"` in the manifest against landscape support in F7 (iOS ignores the field; Android would lock): pick one. (e) `tests/phone.mjs` is "optional" in 2.2 but "`npm run check:phone` reports no offenders" is an acceptance criterion in section 7. (f) `showTab("live")` must also hide `#lvPick`, as `openLive()` does today (line 1343) and the tab handler does not.

**G27. Local verification does not cover the sub-path or the update flow** (minor; section 5 step 14). `npx serve .` serves at `/`, so a wrong absolute path would pass locally and fail at `/rotation-fantasy/`. Fix: serve the parent folder so the address is `http://localhost:PORT/rotation-fantasy/` (check that the server keeps the trailing slash), and add to step 14: edit `index.html`, reload, banner appears, Reload shows the change, no banner while the clock runs.

**G28. New `state.live` fields are only half migrated** (minor; 3.1). Only `ackAt` gets a migration line. The others work by accident (`undefined !== at`, falsy flags). Fix: one line, `state.live = Object.assign(liveDefaults(), state.live)`, and have `liveState()` use the same `liveDefaults()`.

**G29. No path for squad edits made in the claude.ai version** (minor; 01-01 "Why no backend"). The new address is a new origin, so the migration lines never see old data, and version 11 has no Backup. The default squad covers the names; edits are lost. Fix: decide and write down: either re-enter by hand, or publish one last artifact version with Back up squad.

**G30. `persistAsked` stops asking after one refusal** (minor; 3.13). Chrome and Safari decide without a prompt and may say no the first time and yes after install. Fix: drop the flag; on each Make lineups call `persisted()` and, if false, `persist()`.

## 3. Improvements

| # | Improvement | Benefit | Cost | Recommendation |
|---|---|---|---|---|
| I1 | Louder beep: square or triangle wave at about 2–3 kHz with gain near 1.0, instead of a 660–880 Hz sine at 0.15–0.5 | A phone speaker is far louder in that range; the specified warning beep is unlikely to be heard beside a pitch | Three numbers in `PATTERNS` | Do now |
| I2 | Sound on/off, Test sound and a "screen stays on" indicator on the Live tab | Mute or check volume without leaving the match; makes G12 visible | One small row under the clock | Do now |
| I3 | Bounded history: Match is the base entry; going to Squad or Live pushes once, switching between those two replaces; tapping Match goes `history.back()` | Back from any tab returns to Match and the next Back leaves, as Android users expect; today's design adds an entry per tab switch, so leaving can take 30 presses after a match | Replaces the `showTab` history line; pairs with G7 | Do now |
| I4 | A visible version label (for example in the settings panel) | The owner can ask the coach "which version do you see" and know whether an update arrived | One constant and one line of text | Do now |
| I5 | `button, .chip, select {touch-action: manipulation}` and `html {overscroll-behavior-y: contain}` | Stops the double-tap zoom on quick ±1' taps on iPhone and the accidental pull-to-refresh reload on Android mid-match | Two CSS lines (https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action, https://developer.chrome.com/blog/overscroll-behavior) | Do now |
| I6 | Trigger ticks in tests by dispatching `visibilitychange` instead of sleeping 600 ms | Deterministic and about 10 s faster; dispatch works in jsdom (measured) | None | Do now |
| I7 | Restore finds `ROTA1:` anywhere in the pasted text | Coach can paste the whole chat message | One regex | Do now |
| I8 | Paint guarantee for "Working…": `requestAnimationFrame` then `setTimeout(0)` instead of a fixed 30 ms | The label is certain to show on a slow phone | One line | Do now |
| I9 | Off-Live banner shows the clock and the next change while running ("12:34 · next change 15'") | The coach on the Match tab keeps the time in view | Small addition to `renderBanner()` | Later |
| I10 | Unit-test `sw.js` in Node's `vm` with fake `caches`, `fetch` and `clients` | The update path has no automated check at all | About 60 lines of test | Later |
| I11 | Device experiment: schedule the coming change beeps on the audio clock at Kick off with the `"playback"` session, and see whether an iPhone still plays them when locked | Would make alerts work with the phone in a pocket, the biggest remaining limit | Unknown; needs a real iPhone; WebKit only says audio "will not be suspended" with this type | Later, as an experiment |
| I12 | Keep `playwright-core` out of `devDependencies`; run the phone check with a one-off install | `npm install` stays small for a check run once | None | Skip if the implementer prefers it in |
| I13 | A backup link (`…/#ROTA1:…`) instead of a pasted code | One tap to restore on Android | It opens Safari, not the home-screen app, on iPhone, so it does not help the main case | Skip |

## 4. Confirmed OK

- **Spec matches the code:** `liveState()` default (line 1206), `liveTick` every 500 ms and its tab check (1249–1258), the 45-second limit (1291), vibration via `buzzed` (1305–1308), the settings handler rebuilding `state.settings` (1186–1192), `openLive` (1340), `ask()` (1089), the copy fallback saying "Copied" without checking (1082), `lang="en"` (line 2), `.lv-clockbar` already wrapping (190).
- **Sub-path:** `./sw.js` registered from `/rotation-fantasy/` gets scope `/rotation-fantasy/`; `start_url` and `scope` `"./"` resolve against the manifest address; all paths in the spec are relative.
- **Worker basics:** `updateViaCache:"none"`; no banner on first install (the `controller` check); `clients.claim()`; the clone order in `pageSWR` works as written (the response itself is never read before it is returned); query strings on the page address still get the cached page.
- **Install criteria:** name, short name, `start_url`, `standalone`, 192 and 512 icons meet Chrome's rules; a service worker is no longer required. Opaque 180 px `apple-touch-icon` and an 80% safe zone for the maskable icon are right.
- **Alert counting:** 1 round plus 3 repeats; no double beep on reload (count and time are saved); the second-half opener is excluded and shown on the half-time card; a re-plan that really splits a shift (`B > start`) alerts correctly; the warning does not repeat after −1'.
- **Tests are feasible:** `beforeParse` can seed `localStorage`; replacing `window.Date.now` is seen by page code; `history.back()` fires `popstate`; `document.hidden` is `false` with `pretendToBeVisual`; the base64url round trip keeps Cyrillic. The `alert/confirm/prompt` regex gives 0 hits on the current file; the external-reference check finds exactly the three Google Fonts lines.
- **Existing tests:** only the synchronous `#generate` assumption breaks (check.mjs lines 90–92 and 124–125), and item 1 covers it. The live test never kicks off, so the new alert code stays quiet there.
- **Repository:** remote `Simosley/rotation-fantasy`, branch `main`; all files are already LF, so `.gitattributes` causes no rewrite. Pillow 11.0.0 and Python 3.11 are installed.
- **Speed:** 11 outfield players plan in 246 ms today; nothing in the spec touches the planner.

## Sources

- HTML standard, activation triggering input events: https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event
- Web Audio API, AudioContext construction and states: https://webaudio.github.io/web-audio-api/
- MDN, `AudioContext.state` (`interrupted` on iOS): https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/state
- MDN, `AudioSession.type`: https://developer.mozilla.org/en-US/docs/Web/API/AudioSession/type
- WebKit 237322 (Web Audio muted by the ringer switch; `playback` since iOS 17): https://bugs.webkit.org/show_bug.cgi?id=237322
- WebKit 273511 and 276016 (context stuck interrupted): https://bugs.webkit.org/show_bug.cgi?id=273511, https://bugs.webkit.org/show_bug.cgi?id=276016
- W3C Web Application Manifest, `id` member: https://www.w3.org/TR/appmanifest/#id-member
- Chromium, history manipulation intervention: https://chromium.googlesource.com/chromium/src/+/main/docs/history_manipulation_intervention.md
- firt.dev, PWA on iOS compatibility notes: https://firt.dev/notes/pwa-ios/
- WebKit 190269 and 181849 (home-screen app storage and cache not shared with Safari): https://bugs.webkit.org/show_bug.cgi?id=190269, https://bugs.webkit.org/show_bug.cgi?id=181849
- MDN, Cache (caches belong to the origin): https://developer.mozilla.org/en-US/docs/Web/API/Cache
- Jake Archibald, caching best practices (GitHub Pages max-age): https://jakearchibald.com/2016/caching-best-practices/
- MDN, `touch-action`: https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action
- Chrome, `overscroll-behavior`: https://developer.chrome.com/blog/overscroll-behavior

Not verified on a device: every iPhone claim above comes from specifications and bug reports, not from a test on a real phone. G1, G2, G11, G12 and G25 should each be confirmed on the coach's iPhone before the first match.
