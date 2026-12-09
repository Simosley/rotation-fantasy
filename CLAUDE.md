# Rotation board

Substitution planner for an amateur 6-a-side football team (5 outfield + 1 keeper, 2 × 25 min).
Used by the coach on a phone, pitch-side. Real player names are Bulgarian and live only on the coach's phone; the repository is public, so the built-in default squad uses placeholders ("Player 4"). Never commit real names. The interface is in English.

## Files
- `index.html`: the whole app (HTML, CSS and JavaScript in one file). No framework, no build step, no libraries.
- `tests/check.mjs`: automated check of the planner, the team's rules and live re-planning.
- `PROJECT_NOTES.md`: team rules, squad, research, past fixes and the to-do list. Read it before planning a feature.

## Commands
- First time: `npm install`
- Check: `npm test` (must pass before any change counts as done). More thorough: `RUNS=10 npm test`
- Run locally: open `index.html` in a browser. For anything with a service worker, serve it instead: `npx serve .` and open http://localhost:3000

## Rules the planner must always keep (the check tests these)
- At most one defender changes per switch. Half-time is exempt.
- No more players change at once than the plan's limit (Auto: 2, or 3 with 5+ reserves).
- Bench waits about 10 minutes at most; players marked Less may wait one shift longer.
- Everyone plays at least 15 minutes; no spell on the pitch under 5 minutes.
- Players with the same priority differ by at most one shift of minutes.
- More players never play less than Normal ones; Less players never more.

## Conventions
- Never use `window.confirm`, `alert` or `prompt`: the claude.ai viewer blocks them silently. Use the in-page `ask(message, okLabel)` dialog.
- Never change the storage key `sixaside-rotation-v2` or the hosting address: it wipes everyone's saved squad. Add new state fields with defaults in the migration lines right after `let state = load() || {…}`.
- A new setting needs four edits: the state defaults, the migration lines, the settings change handler (it rebuilds `state.settings` from the controls, so a missing field gets dropped), and `renderSettings()`.
- Colours are CSS variables on `:root`, redefined in both dark-mode blocks.
- Phone first: check at 320 px wide; inputs and selects 16 px or larger; tap targets at least 44 px.
- Every new planner rule or feature gets a scenario or assertion in `tests/check.mjs`.
- Keep "Make lineups" under ~300 ms on a desktop for 11 outfield players (the check prints the time).

## Gotchas
- `generateCore()` serves both "Make lineups" and live re-planning (`replan()`): a scoring change in `evaluate()` affects both.
- `planFor()` chooses the change interval and changes-at-once for Auto mode; `buildShifts()` splits each half into shifts.
- The live clock is based on `Date.now()` and saved in `state.live`, so it survives reloads and a locked screen.
- Player sets are bitmasks, so the rotation supports at most 31 outfield players.
- iPhone: no vibration at all; screen wake lock needs iOS 16.4+ in Safari and iOS 18.4+ as a home-screen app.

## Finishing a task
1. `npm test` passes.
2. Update "Fixed so far" and "To do" in `PROJECT_NOTES.md`.
3. Commit with a short message saying what changed for the coach.
