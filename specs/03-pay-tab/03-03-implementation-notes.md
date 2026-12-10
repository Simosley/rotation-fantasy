# 03-03 Implementation notes: the Pay tab

**Implements:** `03-01-spec.md` revision 2 (after `03-02-review.md` and the owner's answers), all sections.
**Date:** 2026-12-10. **Release:** `APP_VERSION` 2026.12.3; `ASSETS_HASH` stays `a91e813e` (only `index.html` changed among cached files; `npm test` confirms it). Storage key unchanged; the only new saved data is `state.pay`.
**Environment:** Windows 11, Node 24.21, jsdom 26.1, playwright-core with the installed Chrome (headless). Nothing was run on a real phone.
**Not committed:** every change is left in the working tree.

Files changed: `index.html`, `tests/check.mjs`, `tests/phone.mjs`, `CLAUDE.md`, `PROJECT_NOTES.md`, this file.

## 1. What was built

### Section 1–2: who pays
- Candidates = `livePayList()`: everyone with `state.present[id]` in squad order, keepers and the spare keeper included.
- **Late arrival fix:** in `replan()`, right after the new plan is stored: `if(ev.type==="in") state.present[ev.id] = true;` then `payFollow()`. No `markStale()`.
- **Not paying today:** `state.pay.skip`. Ghost button **Change who pays** opens an inline chip panel (`#payChips`, one `.chip` per candidate, pressed = pays) with a one-line hint. Skipped players are listed as "Not paying: …" (plain text). Skipping a player who has a record asks `"Тишо has paid €4.50. Leave them out of the split anyway? Their payment stays on the sheet."` / **Leave out**; the record then shows under "Paid, not on the list".
- Records of people who are not payers any more (unticked, removed, skipped) show under **Paid, not on the list** as small buttons "Иван €4.50"; a tap asks `"Remove Иван's €4.50 from the sheet?"` / **Remove**.
- **Wrong list? Change who's here on Match** (a ghost button, `goTab("match")`) under the list, hidden on a frozen sheet. With no candidates: "Mark who's here on the Match tab first." and **Who's here**.

### Section 3: the share
- `shareCents(cost, people)` exactly as specified. `state.pay.share` is `null` until the first mark, which stores `share = calc`; later marks record that share; removing the last record sets it back to `null`.
- **Price check:** when the share is announced and `calc !== share`, a `.stale` box: "With 11 people it would be €5.00 each." / "With a cost of €60.00 …" / "With 11 people and €60.00 …" and **Use €5.00**. Use asks `"Change the share to €5.00 for everyone? 8 who paid €4.50 then owe €0.50."` (the second sentence per amount only when someone paid another amount; "1 who paid €4.50 is owed €0.50 back" in the other direction).
- Cost 0: "Nothing to pay." in place of the summary; unpaid rows disabled.

### Section 4: the tab
- Fourth tab **Pay**; static `<div id="tab-pay" hidden>` with one panel. Fixed HTML: heading, the frozen box (`#payFrozen`, `.stale`, with **Clear marks**), the cost label and `<input id="payCost" type="text" inputmode="decimal" enterkeyhint="done" autocomplete="off">` (16 px). `renderPay()` fills `#payPrice`, `#paySum`, `#payRows`, `#payGone`, `#payMore`, `#payActs`, each only when its HTML changed (`putHTML`), so unchanged nodes stay (a tap is never lost).
- Cost box: `input` → `parseEur()`; a number different from the saved cost is saved and the tab redrawn (`renderPay()` writes the box's value only while it isn't `document.activeElement`); anything else changes nothing. `change` → a number is shown tidied (`costText`), otherwise the box goes back to the saved cost and `toast("Not an amount. Kept €50.00.")`; nothing else is redrawn on `change`. Enter blurs; focus selects.
- Summary: "€4.50 each" (display font, 26 px), "12 people · €50.00 match", the pitch line ("€14.00 still to collect for the pitch" / "Pitch covered · €4.00 over" / "Pitch covered"), "+ €4.50 from people not on the list" and "€0.50 to give back" when not zero, then "Paid 8 of 12 · €36.00 in" or "Everyone has paid · €54.00" (Copy becomes `.solid`).
- Rows: `<button class="payrow" data-pay aria-pressed>` with the number chip, the name and the status ("Not paid · **€4.50**" in full ink; "Paid €4.50 ✓" quiet on `--brand-soft`; "Paid €4.50 · owes €0.50" / "Paid €5.00 · €0.50 back" with the difference in `--warn-ink`). Name and status sit in one wrapping box next to the chip, so the status goes to the right of a short name and under a long one. All names through `esc()`.
- Tapping: unpaid → record `{cents: share, name, num, at}` with no question (first mark also sets `day` and `share`); paid at the share → `ask("Mark Тишо as not paid?", "Not paid")`; paid another amount → `ask("Тишо paid €4.50. The share is now €5.00.", "Paid the extra €0.50", "Not paid at all")` (or "Gave €0.50 back"). Nothing on the tab calls `markStale()` or creates `state.live`.
- Buttons in `.actions`: Copy for group chat, Share (only with `navigator.share`), Clear marks (with a record or skip); Copy and Share disabled with nobody on the list.
- `ask(message, yes, alt)`: `#askAlt` hidden unless `alt` is given; with three buttons `.ask-btns.three` stacks them (`column-reverse`: the main button on top, Cancel at the bottom; 252 × 48 px each at 320 px in Chrome). Resolves `true`, `"alt"` or `false`; two-argument callers unchanged.

### Section 5: the sheet's day
- `dayOf(ms)` (local `YYYY-MM-DD`), `today()`, `dayText()` with fixed weekday and month arrays. No `new Date()` without an argument, no `toISOString()`, no locale.
- `payFollow()`: if not frozen, `list = day ? livePayList() : null`. Called from `markStale()` (every attendance, squad and settings path), `replan()`, every Pay action (through `payTidy()` or directly) and `renderPay()`.
- Frozen = `day !== null && day < today()`: the stored `list` is used, late payments can be marked, skip can be changed, the Match link is hidden, the frozen box shows "Sheet from Wed 9 Dec. Attendance changes on Match don't change it."
- Clear marks: `ask("Clear the payment sheet? The cost stays €50.00.", "Clear marks")` (frozen: "Clear the sheet from Wed 9 Dec? …") → `paid`, `skip` empty; `day`, `share`, `basis`, `list` null.
- `renderPay()` runs on `showTab("pay")`, after every Pay action, and from the `visibilitychange` handler when Pay is open. Not from `liveStep()`.

### Section 6: data
- `state.pay = {cost:5000, share:null, basis:null, day:null, list:null, skip:{}, paid:{}}` in the state defaults; the migration line `state.pay = payRepair(state.pay)` repairs everything listed in the spec (arrays rejected as objects, records with a non-integer or negative `cents` dropped, `name` not a string → `""`, skip values other than `true` dropped, no records → `share`, `basis`, `day` null). `payDefaults`, `payRepair`, `isPlainObj`, `ownKey` are function declarations, because the migration runs before the rest of the script.
- Records are looked up with `Object.prototype.hasOwnProperty.call` (`ownKey`).
- Names: the squad's current name and number while the id is in the squad, the stored one otherwise; records store name and number when marked and when settled.
- Backup/Restore do not carry `state.pay`; Restore and Reset squad leave it alone (the candidates change because everybody is marked here).
- `window.rotaPay = {shareCents, parseEur, fmtEur, costText, dayOf, dayText, payView, payText}` on the line before `})();`. `payView()` returns every field of the spec plus `announced` and `cands` (see 2). The tab and `payText()` read only `payView()`.

### Section 7: group-chat text
- `payText()` as specified: date (`day` or today), the share with "(€50.00, 12 people, rounded up: €4.00 over)" / "€X short of the cost" / nothing extra, "Not paid yet (n): …" first, "Paid (n): …", "Everyone has paid." in place of the two lists, "Still owe €X: …" and "To give back €X: …" grouped by amount, "Paid, not on the list: Иван €4.50". Copy → `copyOut(payText(), "Copied. Paste it in the group chat.")`; Share → `navigator.share({title:"Pitch money", text})` with the same fallback as `sharePlan()`.

### Section 8: other changes
- `const TABS = ["match","squad","live","pay"]` used by `currentTab()`, `showTab()` (hides every other `#tab-…`; an unknown name falls back to Match) and the init history check. `goTab()` and `popstate` unchanged.
- CSS: `.tabs button{padding:8px 14px}`, under 420 px `padding:8px 10px`; the Pay styles; one new variable `--warn-ink` in all three `:root` blocks.
- `CLAUDE.md`: Files (the Pay tab; `check.mjs` and `phone.mjs` lines), Conventions (`ask(message, yes, alt)`, money in whole cents, dates, `window.rotaPay` as the only test hook, Pay never calls `markStale()`, `TABS`), the History line (Squad/Live/Pay), "spec 03" → "spec 04" in the lock-test paragraph with a note on the old spec files.
- `PROJECT_NOTES.md`: Features (Pay tab; Late arrival marks the player here; storage and guests), Fixed so far (spec 03 block), To do (Pay device checks in item 1; item 7, later Pay ideas), "spec 03" → "spec 04" in items 2, 5, 6 and in "How to read" (two places), the line about the old spec files, How it was tested.

### Section 9: tests
- `check.mjs`: `tab()` knows "pay"; new section 7 with 16 scenarios named "pay: …", covering the 19 items of the spec (1–4 in "pay: share and parser (pure)"; 5 basics; 6 announced price; 7 not paying today; 8 paid, not on the list; 9 cost box; 10 the sheet's day; 11 late arrival; 12 group-chat text; 13 history; 14 saved data; 15 banner; 16 names escaped; 17 backup and squad reset; 18 ask with two and three buttons; 19 random sequence). The fake clock is set with local times; the section sets `process.env.TZ = "Europe/Sofia"` (and puts it back after) so the `toISOString()` break is caught on a machine in any time zone.
- `phone.mjs` layout loop, before the Live part, at every size: Pay reached by taps (three rows marked, one unticked on Match, Use the new share), the four tabs on one row, two rows "owe", no Pay text cut off (`scrollWidth ≤ clientWidth`), the three-button box stacked (screenshot), a cost typed with `fill` and a row tapped (`page.tap`) straight away → marked and the box shows "60", Pay with the clock banner during the match, Pay at 150 % text. Screenshots `8-pay`, `8b-pay-ask`, `8c-pay-cost`, `9-pay-banner`, `10-pay-150`.

## 2. Where this departs from the spec, and why

1. **One more saved field, `state.pay.basis` = `{cost, people}`**, set together with `share` (first mark, Use) and cleared with it. The price check must say "With 11 people …", "With a cost of €60.00 …" or both, and the spec's data model doesn't record which number moved since the share was announced. Without `basis` (damaged data) the text uses the "both" wording. The migration repairs it like the other fields.
2. **`payView()` returns two extra fields:** `announced` (`share !== null`, for the price check) and `cands` (the candidates before skip, for the chip panel). All the spec's fields are there, with the spec's meaning.
3. **`renderPay()` calls `payFollow()` but doesn't save.** Every path that changes the list already saves (`markStale()`, `replan()`, the Pay actions). A save inside the render would also have hidden the named break "a mark not saved".
4. **Empty list.** The spec says the tab shows "only" the hint and **Who's here**. The cost box and the summary are hidden. These stay visible: "Paid, not on the list" (if there are records), Copy and Share (disabled, as test 12 requires), and Clear marks (if there is something to clear, otherwise those records couldn't be removed). On a frozen sheet with an empty stored list the hint is "Nobody is on this sheet." without the Match button, because Match no longer changes that sheet.
5. **Cost 0 disables only the unpaid rows**, so a payment marked before the cost went to 0 can still be unmarked or settled. Unpaid rows are also disabled when the announced share is €0.00 (after "Use €0.00" with cost 0), so no €0.00 marks can happen. With everyone skipped the summary reads "Everyone here is left out of the split." instead of "€0.00 each".
6. **Clear marks on a frozen sheet** is only in the frozen box, not also in the button row, so the same button doesn't show twice.
7. **The sheet's day also goes when the last skip is removed and there are no records.** The spec resets `day` when the last record goes (with no skip). The same rule ("an empty sheet has no day") now also covers removing the last skip.
8. **New colour `--warn-ink`** (light `#8A5A00`, dark `#F2C200`, in all three `:root` blocks) for "owes €0.50" / "€0.50 back". The `.stale` warning colour is the star yellow, which is unreadable as text on a light background. The dark-mode value is that yellow.
9. **Group-chat text edge cases:** "Nothing to pay." replaces the lists when the share is €0.00 and nobody has paid. When everyone has paid but someone is owed money back, "Everyone has paid." still shows (the spec's condition is "nothing owed"), followed by the "To give back €X: …" line. The Pay tab's own "Everyone has paid" (and the solid Copy button) needs both nothing owed and nothing to give back, as section 4.4 says. "Not paying" players are not in the chat text, because section 7 doesn't list them.
10. **The chip panel has a one-line hint** ("Tap someone to leave them out of the split. Attendance and lineups don't change.").
11. **The `change` handler also saves the cost** if no `input` event came before it with that value. In real browsers an `input` always comes first; when the saved cost is already that value, nothing is redrawn.
12. **Tests:** test 19 reopens the saved state every 10 steps (30 reopens), not after every step, to keep `npm test` short. The four-tabs-on-one-row check in `phone.mjs` runs at every size, not only at 320 px, and it holds everywhere. `check.mjs` section 7 sets `TZ=Europe/Sofia` for its own run (see section 1, "Section 9: tests"). The 19 test items of section 9 are in 16 scenarios: items 1–4 share one.

## 3. Deliberate breaks

Every break is one exact replacement (it must match exactly once) in a scratch copy under `C:\Users\Simos\AppData\Local\Temp\claude\s\912103925796\scratchpad\impl03\breaks\`, made by `breaks.mjs` in the same scratch folder, then `PAGE=<copy> node tests/check.mjs` (three at a time). The repository's files were never edited for a break. Run against the final code (and once before, on an earlier version: same result). "Caught" = exit code 1; the count is the number of failing `pay: …` checks. While three runs share the CPU, the speed check ("Make lineups" < 300 ms) also failed in most runs (306–404 ms), and in break 14 the known Units flake (To do 4) showed up once. In every break at least one Pay check failed, as listed.

| # | Break | Result | Pay checks failing | First Pay message |
|---|---|---|---|---|
| 1 | `Math.ceil` → `Math.round` in `shareCents` | caught (53 s) | 46 | pay: share and parser (pure): shareCents(5000, 11) = 450, expected 500 |
| 2 | keepers left out of the candidates (`p.pos !== "GK"`) | caught (52 s) | 45 | pay: basics: summary: "€5.00 each10 people · …" |
| 3 | a mark not saved (no `save()` after a row tap) | caught (53 s) | 29 | pay: basics: saved: {…"paid":{}} ; the mark didn't survive a reload |
| 4 | unmark without the box | caught (49 s) | 7 | pay: basics: box: "" ; Cancel removed the payment |
| 5 | `markStale()` in the row handler | caught (49 s) | 3 | pay: basics: the Pay tab touched the plan: stale true |
| 6 | "pay" missing from `currentTab()` | caught (49 s) | 6 | pay: the sheet's day: the frozen box didn't appear …; pay: history: on Pay, the Match tab: tab pay |
| 7 | "pay" missing from the init history check | caught (49 s) | 36 | pay: basics: the mark didn't survive a reload (the reload opened Match) |
| 8 | gone records left out of the money in (`toPitch` without `inGone`) | caught (47 s) | 200 | pay: paid, not on the list: numbers: … toPitch 5000 |
| 9 | `day` from `toISOString()` | caught (49 s) | 1 | pay: share and parser (pure): a mark at 00:30 on 10 Dec has day 2026-12-09 |
| 10 | a name not escaped (rows) | caught (49 s) | 3 | pay: names escaped: row: "…<img src="x" onerror=…>" |
| 11 | the cost input rebuilt on `input` | caught (50 s) | 9 | pay: cost box: the cost box was replaced or lost the focus while typing |
| 12 | the rows rebuilt on `change` | caught (50 s) | 1 | pay: cost box: the rows were rebuilt on change (a tap that left the box would be lost) |
| 13 | "Paid the extra" keeps the old amount | caught (51 s) | 4 | pay: announced price: "Paid the extra" left 450 |
| 14 | Clear marks leaves `day` | caught (51 s) | 3 | pay: the sheet's day: after Clear marks: {… "day":"2026-12-09" …} |
| 15 | the late-arrival line removed from `replan()` | caught (51 s) | 2 | pay: late arrival: present false, stale false |
| 16 | `paid: []` not repaired (`typeof` check only) | caught (49 s) | 1 | pay: saved data: with paid: [] a mark wasn't saved |
| 17 | the frozen sheet following Match (`payFollow()` without the frozen check) | caught (49 s) | 2 | pay: the sheet's day: the frozen sheet followed Match: p4,p5,p13 |
| 18 | Use without the box | caught (49 s) | 3 | pay: announced price: Use changed the share without asking |
| 19 | the share not fixed at the first mark (marks at `calc`, `share` never set) | caught (43 s) | 10 | pay: basics: saved: {"share":null …}; pay: announced price: share after the first mark: null |

**19 of 19 caught.** Break 9 is caught by one check only: the mark at 00:30 local in Sofia. The check sets the time zone itself, so this holds on any machine.

## 4. Test results and timings (this desktop)

| Run | Result | Time |
|---|---|---|
| `npm test` before this change (baseline) | all passed | 28 s |
| `npm test` final, two runs on an idle machine | all passed both times (93 rows in `check.mjs`'s table, 16 of them "pay: …"; `sw.mjs` all 16 scenarios) | 43 s, 43 s |
| the Pay section alone (scratch runner without sections 2–6) | all 16 passed | about 14 s (most of it the random sequence's dialogs and reopens) |
| "Make lineups", 11 outfield, in `npm test` | under 300 ms | 210–217 ms in the final runs (249 ms in the baseline run) |
| `PARTS=layout npm run check:phone` (three runs while fixing the rows) | no offenders | 49 s |
| `npm run check:phone` (layout at 6 sizes, then the update part) | no offenders; update: all 7 steps passed in 38 s (hung check with `"dropChecks"`: reload 1.1 s after the tap; without: 11.2 s) | 86 s |
| the 19 named breaks, three at a time | 19 of 19 caught | about 6 minutes per pass |

Screenshots checked by eye (320 × 568, 375 dark, 320 at 150 % text, 568 × 320 with the banner, the three-button box). Two fixes came from them: (a) every row wrapped to two lines at 320 px (the name had a 7-em basis): the name and the status now sit in one wrapping box next to the number chip, so short names keep the status on their line and a long name ("Александър Петров-Стоянов") wraps under the name without leaving the chip alone; (b) a blue tap highlight stayed over the tapped row behind the dialog in Chrome's touch mode: `-webkit-tap-highlight-color: transparent` on rows (the row's own colour change is the feedback).

## 5. Left open / not verified

- **Nothing was run on a real phone.** To check on the coach's phones (added to To do 1 in `PROJECT_NOTES.md`):
  - the decimal keypad on iPhone and Android, with both "," and ".";
  - typing a cost, then tapping a row straight away, marks the row (measured only in headless Chrome with touch emulation; iPhone's decimal keypad has no Enter key, so that tap is what leaves the box);
  - the look of "✓", which neither stored font has, so the phone's own font draws it;
  - the three-button box at 320 px;
  - pasting the chat text into Viber and WhatsApp.
- **The sheet freezes at local midnight** (accepted in the spec). After a late match, a payment collected after midnight can still be marked, but attendance changes no longer reach that sheet.
- **Not changed (existing pattern, noted):** `state.present[id]` is read as a plain property everywhere (Match, the planner, the Pay list). A squad id like `constructor` that is *not* ticked would read as here. Such ids can only come from a Restore line. `state.pay` itself uses `hasOwnProperty`, and the test covers ticked `constructor`/`toString` players.
- `specs/03-pay-tab/` (spec, review and these notes) is untracked in git; nothing is committed.
