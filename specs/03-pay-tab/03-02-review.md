# 03-02 Review of the Pay tab spec

**Reviewed:** `03-01-spec.md` (revision 1) against `index.html` (2,494 lines, `APP_VERSION` 2026.12.2), `tests/check.mjs`, `tests/phone.mjs`, `CLAUDE.md`, `PROJECT_NOTES.md`, commit `6f06627`.
**Date:** 2026-12-10
**How:** read all of the above; ran ten experiments in a scratch folder outside the repository (Node 24.21, jsdom 26.1, playwright-core 1.65.2 with headless Chrome 158, always on a copy of the app); `npm test` passes on the untouched repository (31 s). Nothing in the repository was changed except this file. Nothing was tested on a real phone.

Line numbers refer to the current `index.html` unless another file is named. "Measured" means I ran it; each gap says how sure I am.

## 1. Summary

The feature is small and the spec has the right shape: one list of who came, money in whole cents, one tap to mark a payment, nothing on the tab touches the plan. The rounding rule is right and the formula is exact (measured over 4 million cases). Most statements about the existing code are true (section 4).

It is not ready to hand over as written, for three reasons.

1. **The payer list can be wrong without any sign of it.** A player added with Live → "Late arrival" plays the match and never appears on the Pay tab; the others each pay too much and the tab ends on "Paid 11 of 11" (measured). One line fixes it.
2. **The weekly routine mixes two matches.** The list is "who is here now", the marks are from the day they were made. The first tap for the next match (Match → Clear) moves every old mark to "Paid but not marked here", and ticking players brings last week's "Paid ✓" back onto this week's rows. Only a hint on the Pay tab stands in the way.
3. **An implementer would be stopped or misled in five places:** the tests can't reach the pure functions (the script is one closed function), the check's fake clock doesn't move `new Date()`, the cost box has no stated event and loses a tap on blur (measured), the fourth tab wraps at 320 px without a CSS change (measured), and several listed tests pass on broken code (measured for one).

On the open question in section 3: offer both actions in one box (G4).

Counts: 1 blocker, 8 major, 8 minor gaps; 14 improvements.

## 2. Gaps

### Blocker

**G1. A player added with "Late arrival" plays but is never on the Pay tab; the others overpay** (blocker; section 2)
- Problem: section 2 says "there is one list of who came". There are two. Live → Late arrival adds the player to the plan and leaves `state.present` alone. Its picker offers exactly the squad players who are *not* in the plan, so the usual late arrival is someone not marked here. With 11 here and one late arrival the Pay tab says "€5.00 each · 11 people" while twelve play. The twelfth has no row. When the eleven rows are green the tab reads "Paid 11 of 11": nothing shows that each of them paid €0.50 too much and one person paid nothing.
- Evidence: `replan()` line 2265 (`players.push(…)`, no write to `state.present`); picker list lines 2327–2328. Measured in jsdom on a copy: p72 unticked, lineups made, Kick off, Late arrival p72 → in `result.players`, `present.p72` still `false`, `stale` `false`. The opposite case is fine: after Injury / leaving the player stays "here" (`present.p18` `true`, measured), which is right, because someone who played part of the match still pays.
- Fix: in `replan()`, where the new plan is stored (line 2309): `if(ev.type==="in") state.present[ev.id] = true;`. No `markStale()`: the plan already has the player. Measured on a copy: the whole of `check.mjs` still passes with that line. Test: untick a player, make lineups, kick off, Late arrival → the Pay tab lists the player, headcount and share follow, `stale` stays `false`. Deliberate break: remove the line.
- Confidence: high (measured).

### Major

**G2. Every other correction of the payer list goes through Match and marks the lineups out of date; and nobody can be left out of the split** (major; sections 2, 9)
- Problem:
  1. The Pay tab "does not change attendance" and sends the coach to Match. Every attendance tap there calls `markStale()` (lines 1538, 1540, 1541). Once lineups exist the results show "Players or settings changed since these lineups were made. Tap Make lineups to update them." (line 1178), also in the middle of a match (measured), where Make lineups then asks to reset the match clock (line 1359). "The plan is never marked out of date by anything on this tab" is true of the tab, not of the route the tab sends the coach on.
  2. Corrections that come up after the lineups are made: a no-show taken out with Live → Injury / leaving (he stays "here", see G1); the spare keeper, who is "here" on a fresh install (13 here, measured) and has never mattered for lineups, so nobody unticks him. Thirteen people → €4.00 each; twelve pay; €48 for a €50 pitch.
  3. Someone who plays and doesn't pay (in many teams the keeper; a guest; a coach who is exempt) can't be expressed at all. Unticking the match keeper clears `state.gk` and picks another keeper (lines 1049–1051). Section 9 puts "free players" out of scope; if it ever applies to this team, the share is wrong every week and there is no workaround.
  4. Guests: to be on the list a person must be in the squad. Squad → Add player works (marked here at once, line 1424, measured), but it also puts "New player" into the outfield rotation as a forward and marks the plan out of date. Fine for a guest who plays; say so in the spec.
- Fix: keep `state.present` as the starting list (the right call: nobody marks attendance twice) and add one control to the Pay tab, **"Not paying today"**:
  - `state.pay.skip = {}` (player id → `true`), cleared by New match.
  - A ghost button under the list, "Change who pays", opens a chip panel like "Starting the match" (`#startChips`, lines 1039–1042): everyone here, pressed = pays.
  - Skipped players don't count in the split and sit at the end of the list as "Not paying" (not a button).
  - It never touches attendance or the plan.
  That one mechanism covers the no-show, the absent spare keeper during a match, a keeper who plays free and an exempt coach. Also show the "Who's here" button always, not only when the list is empty ("Wrong list? Change who's here on Match").
  Ask the owner before revising: does the keeper pay, does the coach pay, does anyone ever play free? If the answer is "everyone always pays", the skip list is still the clean answer to the no-show; without it, section 2 must say that fixing the list after lineups are made shows the out-of-date notice.
- Confidence: high for the facts (measured, code); medium that the owner wants the extra control.

**G3. Last match's marks and the next match's attendance mix; `day` is never reset** (major; sections 2, 5)
- Problem:
  1. The first thing the coach does for the next match is Match → Clear (`#allOut`, line 1541: one tap, no confirmation) and tick who came. After Clear every mark of last week is in "Paid but not marked here". Each player ticked again comes back as "Paid €4.50 ✓" on this week's sheet. The only guard is the hint box on the Pay tab, and it doesn't stop a tap: two new payments marked before reading it and the sheet is half last week, half this week.
  2. Section 5 keeps old marks because "the coach may collect the next day". That holds only until the first attendance tap for the next match: who has *not* paid is stored nowhere, it is worked out from `state.present`.
  3. `day` is set at the first mark and cleared only by New match. Unmark the only record and `day` stays. Section 5 shows the hint box when "`day` is before today"; section 3.1 shows nothing "when there are no marks". Two rules, and the first one announces marks that don't exist.
  4. A match that ends near midnight is "old" at 00:00, in the middle of collecting.
- Fix (recommended): the sheet belongs to its day.
  - `state.pay.list`: the payer list `[{id, name, num}]`, stored on every attendance change (`markStale()`, line 1377, is on all of those paths) and on every mark, as long as there are no marks or `day` is today.
  - Once `day` is before today the Pay tab shows `list`, and Match no longer changes it. Last match's sheet stays readable (who paid, who didn't), late payments can still be marked, and the top of the tab says "Sheet from Wed 9 Dec" with the clear button next to it, in the `.stale` style (line 113).
  - Clearing sets `paid = {}`, `day = null`, `list = null`, `skip = {}`; the tab follows Match again.
  - `day = null` whenever the last mark is removed. The old-marks box needs at least one mark.
  - Cost: one field, about ten lines, two tests (next day: Clear on Match and tick other players → the sheet is unchanged; clear → it follows Match). Price: after its day a sheet's list can't be corrected any more.
  - If that is more than wanted: keep the live list, but (a) reset `day` with the last mark, (b) show the old-marks hint on Match too, under "Who's here today", because that is where the coach is when the next match starts, (c) say in section 5 that the unpaid list of the last match is gone with the first attendance tap.
- Confidence: high for the facts (code); medium for the choice of fix.

**G4. Section 3's open question: a paid player whose share changed** (major; section 3)
- Problem with "settle first, then tap again to unmark":
  1. To unmark a player who was tapped by mistake, the coach must first confirm that a top-up was paid. That is false, and for a moment the totals count money that never came in.
  2. Nothing on screen says the second tap exists. The box offers "Settled" and "Cancel"; a coach who wants "not paid" sees no way to get there.
  3. The same dead end for "€0.50 back".
- Recommendation: **one box, both actions.**
  - `ask(message, yes, alt)`: an optional third button (`#askAlt`, hidden unless `alt` is given). It resolves `true`, `"alt"` or `false`; Cancel, the backdrop, Back and a tab change still give `false` (lines 1304–1318; today's callers pass two arguments and see no difference).
  - Owes: "Тишо paid €4.50. The share is now €5.00." → **Paid the extra €0.50** (solid) · **Not paid at all** · **Cancel**.
  - Back: "Тишо paid €5.00. The share is now €4.50." → **Gave €0.50 back** · **Not paid at all** · **Cancel**.
  - With three buttons the box stacks them. Measured at 320 px: side by side each button is 77 px wide and "Paid the extra €0.50" wraps to four lines (113 px tall); stacked, each is 252 × 48 px.
  - Tests: each of the three answers; Back closes the box and changes nothing; the delete confirmation on Squad still shows two buttons.
- If the dialog must stay as it is, the next best is one rule with no "settle" at all: a tap on any paid row asks "Mark Тишо as not paid?"; to record a top-up, unmark and tap again (three taps, no new concept). It is still better than the spec's two boxes, because it has no dead end.
- See also I2: if the team doesn't chase 50 cents, most of these rows should never appear.
- Confidence: high that the spec's flow has a dead end; medium on wording.

**G5. The tests cannot call `shareCents`, `parseEur`, `fmtEur` or `payView`** (major; sections 4, 8)
- Problem: section 4 says "top level, so `check.mjs` can call them through the page window, like the planner". The whole script is one function (`(function(){ "use strict";`, line 519, closed at line 2491), so nothing in it is on `window`, and `check.mjs` never calls a page function: it clicks, and reads `localStorage` (`stored()`, check.mjs:177). The planner is not called through the window either. Tests 1–3 (16 values, a sweep of 12,400 cases, the parser table) can't be written as described.
- Evidence: no `window.x =` anywhere in `index.html` (searched); every `page.w.…(` call in `check.mjs` is a browser API.
- Fix: one line before the closing `})();`: `window.rotaPay = {shareCents, parseEur, fmtEur, payView, payText};` (helpers that read; nothing that changes state), noted in `CLAUDE.md`. Driving 12,400 cases through the cost box and the attendance chips instead would be slow and would test the page, not the maths.
- Confidence: high.

**G6. Dates: the fake clock, the UTC trap, text that depends on the browser, wrong weekdays in the spec** (major; sections 4, 5, 6, 8)
- Problem:
  1. `openPage()` replaces only `Date.now` (check.mjs:72). `new Date()` in the page is still the real date. Measured: fake now = Wed 9 Dec → `new Date()` gives Thu 10 Dec, `new Date(Date.now())` gives Wed 9 Dec. Tests 8 and 9 ("fake date") only work if the page builds every date from `Date.now()` (line 1938 already does).
  2. "YYYY-MM-DD (local date)": the short way to write it, `toISOString().slice(0,10)`, is UTC. In Sofia it gives yesterday between midnight and 02:00 (03:00 in summer). Measured: 00:30 on 10 Dec → `"2026-12-09"`. `new Date("2026-12-09")` is UTC midnight too.
  3. `toLocaleDateString("en-GB", …)` returns whatever the browser's data says. Node 24 (ICU 78) and Chrome 158 give "Wed 9 Dec" and "Sat 5 Sept" (measured); another engine or version may write "Sep" or add a comma (Safari not run). Test 9 wants exact text.
  4. The examples are wrong for 2026: 9 December and 2 December are Wednesdays, not Tuesdays ("Tue 9 Dec", "Tue 2 Dec" in sections 3, 5, 6). A test written from the example fails on correct code.
- Fix: two helpers and no locale:
  - `dayOf(ms)`: `const d = new Date(ms)` → `getFullYear()`, `getMonth()+1`, `getDate()`, padded; `today = () => dayOf(Date.now())`. The strings compare with `<`.
  - `dayText("2026-12-09")`: split the string, `new Date(y, m-1, d)`, two arrays (`["Sun","Mon",…]`, `["Jan","Feb",…]`) → "Wed 9 Dec" on every phone.
  - Tests: fake now at local noon (`new Date(2026, 11, 9, 12).getTime()`) for the exact text; fake now at 00:30 local → `day` is that local date (this fails for the `toISOString` version on a machine in Sofia).
  - Correct the examples in the spec.
- Confidence: high (measured).

**G7. The cost box: which event, what happens while typing, what happens on blur** (major; section 3.2, test 7)
- Problem:
  1. No event is named. The check's `set()` helper fires `change` only (check.mjs:178); the other text boxes are tested with `input` (check.mjs:756, 772).
  2. "An empty or invalid value shows a hint … and no shares." Typing "47,5" passes through "47,", which the spec's pattern rejects (measured: "50," and "50." → `null`); changing 50 to 45 passes through an empty box. Checked on every keystroke, the hint flashes and all shares vanish and return. What a row tap does while there are "no shares" is not said.
  3. If `renderPay()` builds the panel with `innerHTML`, like the other renders here, the box is replaced on every keystroke: focus and keyboard are gone. The squad's `input` handler avoids re-rendering for this reason (lines 1395–1401).
  4. "On blur the box shows the saved value again." If that redraw rebuilds the rows, the tap that caused the blur is lost. Measured in Chrome, touch and mouse: box focused and edited, tap on a row, rows rebuilt in the `change` handler → the events are `change`, `blur`, and no `click`. With the rows left in place the click arrives. The iPhone decimal keypad has no Enter key, so tapping a row is the natural way to leave the box.
  5. "Clamped to 0–1000 €" (section 3), "the 0–100000 clamp" (section 4) and "null or clamped (pick one)" (test 2) disagree. As written, "5000" passes the pattern and is clamped: a typo for 50.00 becomes €1000.00 without a word (measured).
  6. What the box shows for a saved cost is not stated: "50" by default, "47.50" after a reload (test 7).
- Fix:
  - The input is fixed HTML in `#tab-pay`: `<input id="payCost" type="text" inputmode="decimal" enterkeyhint="done" autocomplete="off">`. `renderPay()` never replaces it and writes its `value` only while it doesn't have the focus.
  - `input`: `c = parseEur(value)`. A number → `state.pay.cost = c`, save, redraw summary and rows. Not a number → change nothing: the shares stay on the saved cost. There is no "no shares" state.
  - `change` (blur, Enter): a number → the box shows it tidied ("47,5" → "47.50"). Not a number → the box goes back to the saved cost and a toast says "Not an amount. Kept €50.00." Nothing else is redrawn: `renderPay()` writes the list only when its HTML changed (the `nextKey` pattern, line 2212).
  - Enter blurs the box. Focus selects the text, so typing replaces "50".
  - `parseEur`: over €1000 → `null`, never clamped. Whole euros show as "50", anything else with two decimals.
  - Tests: `input`, then `change`; after an `input` event the box is the same element and still `document.activeElement`; the row buttons are the same nodes before and after a `change` that changed nothing; "5000" leaves the cost as it was. In `phone.mjs`: type a cost, tap a row straight away, the row is paid.
- The keypad choice itself is right: `type="text"` with `inputmode="decimal"` and both separators accepted. `type="number"` would be worse: the keypad's separator follows the phone's settings and Safari has had bugs where it and number inputs disagree (Sources).
- Confidence: high (points 2, 4, 5 measured; the rest from the code).

**G8. Four tabs: the row wraps at 320 px, the landscape header grows, and one missed list goes unnoticed** (major; sections 3, 7, 8)
- Problem 1, layout. "Reduce the padding if needed": it is needed, and under 420 px is not the only place. Measured in headless Chrome with the app's fonts:

  | | 320 × 568 | 360–412 wide | 568 × 320 | 150 % text |
  |---|---|---|---|---|
  | today, 3 tabs | 1 row, header 118 px | 1 row | header 93 px | 2 rows at 320, 1 row from 360 |
  | 4 tabs, no CSS change | **2 rows** (Pay alone, 288 px wide), header **162 px**; 214 px with the clock banner | 1 row | header **121 px**: the title block is squeezed to 213 px and "Rotation board" wraps | 2 rows up to 390 |
  | 4 tabs, 14 px padding, 10 px under 420 px | 1 row (81/81/64/62 px), 118 px | 1 row | 93 px | 2 rows at 320 only |

  At 640 × 360 the header also grows (77 → 93 px) without the change. To do 3 in `PROJECT_NOTES.md` already says the landscape header is too tall.
- Fix 1: line 70 `padding:8px 14px`; line 299 `.tabs button{flex:1 1 auto;padding:8px 10px}`. The narrowest tab is then 62 px at 320 px.
- Problem 2, the lists. "Every other place that lists the tabs" is: `currentTab()` line 595, `showTab()` lines 2361 and 2363, init line 2474, and check.mjs:166. Measured on a copy with "pay" missing from `currentTab()` only:
  - tapping **Match** on the Pay tab does nothing (`goTab()` believes it is on Match, line 2369);
  - Pay → Squad → Pay → Live leaves 5 history entries instead of 2;
  - a dialog on Pay pushes `{tab:"match", modal:true}`.
  Test 10 as written passes on that break: Back works through `popstate`, and attendance clicks in jsdom work on a hidden tab. With "pay" missing from the init list a reload on Pay opens Match; test 10 catches that one.
- Fix 2: one `const TABS = ["match","squad","live","pay"]` used in all four places in `index.html` (`showTab()` loops over it; a name not in it falls back to "match"). Tests: on Pay tap the Match tab → Match shows and `history.state.tab === "match"`; Match → Pay → Squad → Pay → Live → `history.length === 2`; reload on Pay → Pay, length 2; reload on Pay with a box open → Pay, then Back → Match; a dialog on Pay, then Back → the dialog is closed, still Pay, the record unchanged.
- Confidence: high (measured). With all lists updated the history behaves exactly as section 7 says (measured, section 4).

**G9. Tests that cannot fail, tests that are missing, and no named breaks** (major; section 8)
- Cannot fail, or too vague:
  1. Test 4, "the plan is not marked out of date": `markStale()` does nothing without a result (line 1377). Unless lineups are made first, the check can never fail. Make lineups, then check `stale === false`, no `.stale` box, and `live` still absent (`CLAUDE.md`: only four functions create `state.live`).
  2. Test 5, "totals follow": give the numbers. 12 here, one paid €4.50, one unticked → 11 × €5.00: "€4.50 in, €50.50 to come"; after the top-up "€5.00 in, €50.00 to come". Add the other direction (one more ticked → 13 × €4.00 → "€0.50 back").
  3. Test 10: see G8. Test 7: name the events (G7). Test 9: the example date is wrong (G6).
  4. Test 1's sweep only uses costs in steps of 50. Use every cent: 0–20000 × 1–31 is 620,031 calls (4 million took 13 ms in Node). The sweep as written does catch `Math.round` (5,117 failures), "floor + 50" (1,632) and whole-euro rounding (6,328) (measured).
- Missing:
  5. The banner on Pay. Section 7 says "check it"; section 8 has nothing. Clock running and a change due → `#banner` has class `now` on Pay and a tap opens Live; at half-time class `ht`; outside a match the update banner shows on Pay.
  6. A tap on a "Paid but not marked here" name asks and removes the record. The "Who's here" button opens Match. The clear button in the old-marks box. Share (`share: true` → `page.shared[0]` has the title and the same text as Copy). A failed copy opens the copy-by-hand box.
  7. Names are escaped: a player called `"><img src=x onerror=…>` on a row, in the not-here line (the stored name of a removed player) and in the `ask()` text. Rows are built with `esc()` (line 584) like everywhere else.
  8. Backup has no `pay` (decode the `ROTA1` line); Restore and Reset squad leave `state.pay` as it was.
  9. Rows are in squad order, carry `aria-pressed`, and a row is in the same place after a tap.
  10. The late arrival (G1).
- Named breaks. The spec asks for breaks but names none. Each of these, made on a scratch copy, must fail: `Math.ceil` → `Math.round`; keepers left out (list built from `rotationPool()`); a mark not saved; unmark without the box; `markStale()` in the row handler; "pay" missing from `currentTab()`; "pay" missing from the init list; not-here records left out of "in"; `day` from `toISOString()`; a name not escaped; the cost box rebuilt on `input`; the rows rebuilt on `change`; the top-up button keeps the old amount; clearing leaves `day`; the late-arrival line removed; `paid: []` not repaired.
- `phone.mjs`: say how the state is reached, by taps, before the Live part: Pay → mark three rows → Match → untick one of the three (he becomes "paid but not here", the other two "owe €0.50") → Pay. Then check: all four tabs have the same `top` at 320 px; no row text is cut off (`scrollWidth ≤ clientWidth`); the three-button box; the cost-then-tap step of G7; Pay with the banner during the match; Pay at 150 % text.
- Confidence: high.

### Minor

**G10. The numbers don't add up once someone is "not here" or is owed money back** (minor; sections 3.3, 3.4, 4)
- `payView()` has no field for money to give back, though rows show "€0.50 back". "Paid 8 of 12 · €36.00 in" counts eight people but, by section 4, adds the money of people who are not on the list. "€54.00 if all pay" leaves that money out. `fmtEur` handles negatives, and nothing here can be negative.
- Fix: name the parts and state one rule: `due = share × people`; `inHere`; `inGone`; `owed` (unpaid shares plus open top-ups); `back`. Always `inHere + owed − back = due`. Show the extra lines only when they are not zero: "+ €4.50 from Иван (not on the list)", "€0.50 to give back", "€4.00 over the cost (rounding up)". Test the rule after every step (I6).
- Confidence: medium on wording; high that the fields are underspecified.

**G11. The texts of section 3 don't fit on one line at 320 px** (minor; section 3)
- Measured with the app's fonts; the panel's inner width at 320 px is 258 px.
  - "Paid €4.50 · owes €0.50" is 163 px at 14 px. With the number chip (28 + 8 px) that leaves 59 px for the name; "Папукчиев" needs 84 px, the long name `phone.mjs` uses needs 227 px.
  - "€4.50 each · 12 people" in the display font: 233 px at 17 px, 274 px at 20 px, 302 px at 22 px.
  - The line under it is 445 px, the progress line 300 px, the three buttons together 406 px.
- Fix: a row may take two lines (name first, status under it or wrapped to the right). The summary is "€4.50 each" alone (185 px at 26 px), with "12 people · €50.00 match" under it in the body font. The buttons go in `.actions` (wraps, line 119).
- Confidence: high (measured).

**G12. Saved data: the guards as written let an array through; records are not checked; the name refresh has no home** (minor; section 4, test 11)
- `typeof [] === "object"`: the migration line and "`paid` an object else `{}`" keep `paid: []`, which test 11 expects to be repaired. Records put on an array are dropped by `JSON.stringify` (measured: `{"paid":[]}`). Add `Array.isArray`.
- Each record needs a check too: `cents` a whole number ≥ 0, else the record is dropped ("€NaN" otherwise). `day` only if it matches `/^\d{4}-\d{2}-\d{2}$/`.
- Look records up with `Object.prototype.hasOwnProperty.call(paid, id)`: on a plain object the ids "constructor" and "toString" read as paid, and both pass Restore's id pattern (line 1470).
- "`name` … refreshed from the squad whenever the player still exists": by which function? A `payView()` that writes state is not pure. Simpler: no refresh. Show the squad's name while the id is in the squad, the record's name otherwise; write the record's name when marking and when settling.
- Confidence: high.

**G13. Group-chat text: open points** (minor; section 6)
- Not said: what an empty list looks like ("Paid (0):"); whether a player with an open top-up is under "Paid" as well; any line for money to give back; which date is shown when nothing is marked (`day` is `null`); what it says when everyone has paid. The weekday in the example is wrong (G6).
- Fix:
  ```
  Pitch money · Wed 9 Dec
  €4.50 each (€50.00, 12 people)
  Not paid yet (4): Ники, Динко, Алекс, Ясен
  Paid (8): Тишо, Ерик, Боби, …
  Still owe €0.50: Тишо
  Paid, not on the list: Иван €4.50
  ```
  "Not paid yet" comes first: chat previews show the first lines, and the message exists to remind those people. A line with nobody in it is left out. Everyone paid → "Everyone has paid." The date is `day`, or today when nothing is marked. A player with an open top-up is in "Paid" and in "Still owe". Copy and Share are disabled when nobody is on the list.
- Confidence: medium (wording); high that the cases are undefined.

**G14. When `renderPay()` runs** (minor; section 7)
- "Also runs when attendance changes on Match (cheap; or just on `showTab`)": pick one. The tab is hidden at that moment, so `showTab("pay")` is enough.
- Add the `visibilitychange` handler (line 2453) when Pay is the open tab: a home-screen app left open on Pay overnight otherwise never shows the old-marks box.
- Not from `liveStep()` (every 500 ms).
- Confidence: high.

**G15. "New match" is the wrong name** (minor; sections 3.7, 5)
- In an app whose first tab is Match, a "New match" button reads like "reset the match" (lineups, clock, attendance). It clears payment marks and nothing else. Call it **Clear marks**; the dialog's button already says that.
- Confidence: medium (taste).

**G16. Renaming "spec 03" to "spec 04"** (minor; section 7)
- The places: `CLAUDE.md:55`; `PROJECT_NOTES.md` lines 145, 155, 156, 166, 174. None in `index.html`, `sw.js` or the tests (searched).
- The ten mentions in the files under `specs/02-…` stay, since old spec files aren't edited. Add one line to `PROJECT_NOTES.md`: "'spec 03' in the files under `specs/02-…` means the locked-alerts work, now spec 04."
- Also worth a line there: payment marks live in the phone's browser storage like the squad (Safari may clear it after 7 days without a visit; the copied chat text is the lasting record).
- Confidence: high.

**G17. Small things** (minor)
- `at` is stored and never shown. Say it is only for looking into a problem later, or drop it.
- "✓" (U+2713) is in neither stored font (the `unicode-range` lines 18–21), so the phone's own font draws it. "€" and "·" are in both (measured: the € is drawn by Unbounded and by Onest, not by a fallback).
- Cost 0 gives "€0.00 each" and rows that can be marked paid at €0.00. Either say "Nothing to pay" or accept it; say which.
- Restore and Reset squad mark everybody here (lines 1430, 1528), so the share changes after either. Expected; one sentence in section 4.
- A squad row renamed in place to another person keeps its id, so a payment follows the row to the new name. Accept.

## 3. Improvements

| # | Change | Why | Cost | Recommendation |
|---|---|---|---|---|
| I1 | Show what is still missing for the pitch: "€14.00 still to collect" → "Pitch covered · €4.00 over" (`cost − in`) | The one number the coach needs when he goes to pay for the pitch. It doesn't depend on shares, top-ups or who is on the list | One field in `payView()`, one line | Do now |
| I2 | Keep the price once it is announced: fix the share at the first payment; when the headcount changes show "With 11 people it would be €5.00 · Use €5.00" instead of turning every paid row into "owes €0.50" | Early arrivals pay on arrival. Each later arrival or no-show otherwise changes eight rows and asks for eight top-ups of 50 cents that nobody will collect. G4's box then appears only after the coach chose the new price | `state.pay.share`, one button, two tests | Ask the owner ("do you collect the 50 cents?"); otherwise later |
| I3 | Unpaid rows in full ink with the amount in bold; paid rows quiet (soft green, tick) | The coach scans for who still owes. The spec mutes exactly those rows | CSS only | Do now |
| I4 | In the chat text, "(rounded up, €4.00 over)" after the share when there is an over | Someone in the group will multiply 12 × 4.50 | A few words | Do now |
| I5 | One `TABS` constant | G8: four lists to keep in step become one | Four edits | Do now |
| I6 | A random-sequence test: 300 steps of mark, unmark, top-up, tick, untick, cost change. After each: the rule of G10; every amount a whole number ≥ 0; no "NaN" or "undefined" in the tab's text; the saved state reopens to the same text | Catches what hand-written cases miss, and pins `payView()` and the page to each other | About 40 lines | Do now |
| I7 | Sweep `shareCents` over every cent | G9 | None | Do now |
| I8 | `parseEur` without floats: euros × 100 + cents from the two captured groups | Already exact for every amount from 0.00 to 9999.99 (measured); this removes the question for the next reader | Two lines | Optional |
| I9 | An "everyone has paid" state: "Everyone has paid · €54.00", Copy for group chat as the solid button | The end of the job is visible, and the copied text is the record | Text and a class | Do now |
| I10 | The "Who's here" link always visible | G2 | One line | Do now |
| I11 | Old marks judged by hours (another day and the last mark over 6 hours ago) instead of midnight | Late matches (G3 point 4) | Small | Later |
| I12 | Rows in the Match tab's order (position, then number, lines 1020–1021) | The order the coach just ticked | A sort | Skip: squad order is fine and simpler |
| I13 | An "Undo" toast after marking a row | Mis-taps | A toast with a button | Skip: the row shows the change and unmarking asks |
| I14 | Free players through G2's "Not paying today" instead of section 9 | One mechanism for four cases | With G2 | With G2 |

## 4. Confirmed OK

- **The rounding rule and the formula.** `Math.ceil(costCents / (people * 50)) * 50` equals the exact integer result for every cost from 0 to 100,000 cents and 1 to 40 people (4,000,040 cases, measured). All 16 values in test 1 are right. The division inside the formula is a float division; it never tipped a result over or under (0 differences from an integer-only version).
- **`parseEur` as specified** returns the right cents for every amount from 0.00 to 9999.99 with a dot, and with a comma (1,000,000 amounts, measured). "50 €", "50,00" and " €50 " parse; "1,000", "1.000,50", "50 EUR", "-5" and "5e1" are refused.
- **History with a fourth tab**, once all lists know "pay" (measured in jsdom): Match → Pay pushes one entry; Pay → Match goes back to the base entry; Pay → Squad → Pay → Live stays at two entries; Back from any of them is Match; a dialog on Pay adds one entry and Back closes it and stays on Pay; a reload on Pay stays on Pay with two entries; a reload with a dialog open lands on Pay. `goTab()` and the `popstate` handler need no change (lines 2367–2379).
- **The banner on Pay.** `renderBanner()` treats every tab other than Live alike (lines 2132, 2143): "Change now · Open Live", "Half-time · See changes" and the clock show on Pay; `liveStep()` runs on every tab (line 2489). With one row of tabs the header plus the clock banner is 170 px of a 568-px screen.
- **A mid-match reload opens Live**, also from Pay (line 2479: `midMatch ? "live" : h0.tab`).
- **Statements about the code that are true:** `flex:1 1 auto` under 420 px (line 299); `copyOut()` (1257), `sharePlan()` and its fallback (1276–1280), `ask()` (1304), `toast()` (1341); the migration lines (565–574); the `#attendance` handler (1535); `.chip[aria-pressed="true"]` in brand colours (line 89); the Share button only where `navigator.share` exists (line 1175); the `tab()` helper (check.mjs:166).
- **Backup, Restore, Reset squad.** `backupCode()` lists its fields (line 1450), so `state.pay` is not in the line; Restore (1528–1529) and Reset (1429–1431) don't touch other state. An older page keeps the field: `load()` only checks `squad` (lines 576–580) and `save()` writes the whole state.
- **`ASSETS_HASH` stays:** the hash skips `./` and `./index.html` (check.mjs:316).
- **Not a setting.** The cost lives in `state.pay`, outside `state.settings`, so `normalizeSettings()` and the shared settings handler are not involved, and nothing marks the plan out of date.
- **Injury / leaving keeps the player on the payer list** (measured), which is the right outcome.
- **`type="text"` with `inputmode="decimal"`** and both separators accepted: the right choice for iPhone and Android keypads (Sources).
- **Whole cents, no confirmation for the frequent tap, `ask()` for the rare one, no `markStale()`**: all sound.

## 5. Verdict

Ready after one revision; no change of approach, no new dependency.

- Fix first: **G1** (one line, otherwise the tab can be wrong and look right).
- Decide: **G3** (the sheet belongs to its day, or at least the three smaller rules) and **G4** (both actions in one box).
- Needed so the implementer is not stopped or misled: **G5** (the `window.rotaPay` hook), **G6** (dates from `Date.now()`, no locale), **G7** (the cost box rules), **G8** (the padding numbers and one `TABS` list), **G9** (tests that can fail, with named breaks).
- G10–G17 are each a few lines of spec.
- Of the improvements, I1, I3, I5 and I6 are worth their cost now.

Three questions for the owner before revising:
1. Does the keeper pay? Does the coach? Does anyone ever play free? (G2)
2. When the headcount changes after some have paid, do you collect or return the 50 cents, or does the price stay as announced? (I2, G4)
3. Do you ever collect the day after, or later? (G3)

## Sources

- MDN, `inputmode` (decimal: digits and the locale's separator, "typically . or ,"; a minus key may or may not show): https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/inputmode
- CSS-Tricks, "Everything You Ever Wanted to Know About inputmode" (the iOS decimal pad; a reader's note that the separator follows the phone's locale; older statement that Android shows its numeric keyboard): https://css-tricks.com/everything-you-ever-wanted-to-know-about-inputmode/
- WebKit 247242 (the decimal keypad and `type="number"` can disagree on the separator; seen as a search summary): https://bugs.webkit.org/show_bug.cgi?id=247242
- Apple Developer Forums 818268 (iOS 26.2 and later with German settings: Safari puts a period into number inputs; seen only as a search summary): https://developer.apple.com/forums/thread/818268

Everything else is from the repository's code and from measurements on copies. Not verified on a device: the keypads, the look of "✓", the tap that leaves the cost box on a real iPhone (measured in desktop headless Chrome with touch emulation), and Safari's date text. The experiments' scripts were kept outside the repository and are not part of this change.
