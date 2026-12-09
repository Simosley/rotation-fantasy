# Rotation board – project notes

Handoff notes for the 6-a-side substitution planner. Read this first in any new session.

## What it is

- One self-contained web page: `index.html` (all HTML, CSS and JavaScript in one file; it was called `rotation.html` before).
- Plans substitutions for an amateur 6-a-side team: 5 outfield players rotate, 1 keeper.
- Currently published as a claude.ai artifact (version 11). Plan: host it on GitHub Pages as `index.html`.
- Everything the coach saves (squad, settings, last plan, live clock) lives in the phone's browser storage under the key `sixaside-rotation-v2`. **Changing that key, or the web address, wipes everyone's saved data.**

## Team rules and decisions

- Match: 2 × 25 minutes. Formation 2-1-2 (2 DEF, 1 MID, 2 FWD). 1-2-2 and 2-2-1 also supported.
- Keeper is picked before the match and isn't part of the rotation. Option: a different keeper in the second half.
- Top players play "a bit more" (priority **More**): #3, #5, #10.
- #13 (the president) is happy to play less (priority **Less**).
- #7 is usually a defender.
- Never change two defenders at the same moment (one defender change per switch). Half-time is exempt.
- At most 2 changes at once by default; Auto allows 3 when there are 5+ reserves, to avoid changes every 3 minutes.
- Bench waits about 10 minutes at most (Less players may wait one shift longer).
- Everyone plays at least 15 minutes. No spells on the pitch shorter than 5 minutes.
- Within the same priority group, minutes differ by at most one shift (5 min).
- Second half starts with a different five (on by default).

## Squad (default)

The repository is public, so the built-in default squad uses placeholder names. The coach enters the real names once in the Squad tab; they stay only on the phone.

| # | Name | Main | Also plays | Priority |
|---|---|---|---|---|
| 1 | Keeper 1 | GK | | |
| 23 | Keeper 2 | GK | | |
| 4 | Player 4 | DEF | | Normal |
| 5 | Player 5 | DEF | MID | More |
| 13 | Player 13 | DEF | | Less |
| 17 | Player 17 | DEF | | Normal |
| 3 | Player 3 | MID | FWD | More |
| 7 | Player 7 | DEF | MID | Normal |
| 10 | Player 10 | MID | FWD | More |
| 8 | Player 8 | FWD | MID | Normal |
| 18 | Player 18 | FWD | | Normal |
| 69 | Player 69 | FWD | | Normal |
| 72 | Player 72 | FWD | | Normal |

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
- **Live tab:** match clock (Kick off / Pause / ±1'), auto-pause at half-time and full time, next-change card with countdown ("Change now" in yellow), current five on a pitch, bench with "on at" times, minutes so far, Injury / leaving and Late arrival (re-plans the rest of the match from the current minute), screen kept awake while running, vibration on Android.
- **Squad tab:** edit names, numbers, main and extra positions, priority (More / Normal / Less), add/remove players, reset to default.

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

## Mobile review (December 2026)

Tested on emulated iPhone SE, iPhone 13, Pixel 7, Galaxy; reviewed by a second model.

- No sideways scrolling down to 320px; no errors. Making lineups ~1.2 s on a slow phone.
- **iPhone Safari tab:** works; screen stays awake on iOS 16.4+; no vibration on any iPhone; saved data can be wiped after 7 days of Safari use without opening the site.
- **iPhone home-screen app:** best for iPhone; exempt from the 7-day wipe; screen-awake needs iOS 18.4+; storage separate from Safari (set the squad up inside the app).
- **Android Chrome:** works fully.
- **claude.ai link:** OK for planning; screen-awake was blocked in testing.

## To do (priority order)

1. **Offline mode:** add `sw.js` (service worker) that caches `index.html`, the manifest and icons, so the app opens at a pitch with no signal.
2. **Installable app:** `manifest.webmanifest` (name, short_name, start_url, display standalone, theme and background colours, 192 and 512 px icons, one maskable), `apple-touch-icon` 180 px, `<meta name="theme-color">`.
3. **Change alerts for iPhone:** sound beep via Web Audio (unlocked by the Kick off tap), full-card flash; keep "Change now" until tapped Done.
4. **Resume mid-match:** on load, if the live clock is running, open the Live tab and re-acquire the screen-awake lock (retry on first tap).
5. **Phone fixes:** inputs/selects at 16 px (stops iPhone zoom), tap targets ≥ 44 px, smaller header on phones, notch padding in landscape (`max(16px, env(safe-area-inset-left))`), wrap the clock buttons and tabs at 150% text size.
6. **Fonts:** drop Google Fonts or self-host them, so a slow connection doesn't leave the page blank.
7. **Feedback while planning:** button shows "Working…" and the planner runs after a short delay.
8. **Share button:** `navigator.share()` to send the plan to Viber/WhatsApp; squad backup and restore as text.
9. **Android back button:** `history.pushState` on tab change, handle `popstate`.
10. Smaller: copy fallback says "Copied" even when it failed; `lang` attribute; long names are cut off in pitch tokens.

## Hosting plan

- Free host with HTTPS: **GitHub Pages** (repository with `index.html`, Settings → Pages) or Cloudflare Pages. Netlify Drop is quick but unclaimed drops are temporary.
- Pick the final address once and keep it: saved data belongs to the address.
- iPhone: Safari → Share → Add to Home Screen. Android: Chrome → ⋮ → Install / Add to Home screen.
- After each update, open the app once with signal so the offline copy refreshes.

## How it was tested

- `npm test` runs `tests/check.mjs`: 12 scenarios (6–11 outfield players, units mode, second-half keeper, must-start players, live injury and late arrival) and checks every team rule. Deliberately breaking the one-defender rule makes it fail, so it does catch regressions.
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
