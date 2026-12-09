// Rotation board – automated check.
// Loads index.html in a simulated browser (jsdom), makes many plans for different squad sizes and
// modes, runs a live match with an injury and a late arrival, and checks the team's rules.
// Usage: npm test            (all scenarios, 3 runs each)
//        RUNS=10 npm test    (more runs per scenario)
// Exit code 0 = all rules hold, 1 = something broke (details printed).

import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const HTML = readFileSync(process.env.PAGE || join(here, "..", "index.html"), "utf8");
const RUNS = +(process.env.RUNS || 3);
const KEY = "sixaside-rotation-v2";
const failures = [];
const fail = (scenario, msg) => failures.push(`${scenario}: ${msg}`);

function openPage() {
  const dom = new JSDOM(HTML, { runScripts: "dangerously", url: "http://localhost/", pretendToBeVisual: true });
  const w = dom.window;
  const errors = [];
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.requestAnimationFrame = f => f();
  w.scrollTo = () => {};
  w.addEventListener("error", e => errors.push(e.message));
  return { w, d: w.document, errors, close: () => w.close() };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const stored = w => JSON.parse(w.localStorage.getItem(KEY));
function set(page, sel, value) { const e = page.d.querySelector(sel); e.value = value; e.dispatchEvent(new page.w.Event("change")); }
function present(page, ids) {
  page.d.querySelector("#allOut").click();
  for (const id of ids) page.d.querySelector(`[data-att="${id}"]`).click();
}
// The in-page confirmation box: answer it.
async function answer(page, yes = true) { await wait(10); page.d.querySelector(yes ? "#askYes" : "#askNo").click(); await wait(10); }

// Rules every plan must follow
function checkPlan(name, r) {
  const K = r.shifts[0].on.length, X = r.plan.X, L = r.plan.L;
  const maxWait = (r.plan.wait || 10) + 1;
  r.shifts.forEach((sh, i) => {
    const ids = sh.on.map(o => o.id);
    if (new Set(ids).size !== ids.length) fail(name, `duplicate player in shift ${sh.start}'`);
    if (ids.length !== K) fail(name, `shift ${sh.start}' has ${ids.length} players`);
    if (i === 0 || sh.half !== r.shifts[i - 1].half) return;           // half-time is a free switch
    const prev = r.shifts[i - 1].on, prevIds = new Set(prev.map(o => o.id));
    const ins = sh.on.filter(o => !prevIds.has(o.id)).length;
    if (ins > X) fail(name, `${ins} changes at ${sh.start}' (max ${X})`);
    const prevDef = new Set(prev.filter(o => o.slot === "DEF").map(o => o.id));
    const newDef = sh.on.filter(o => o.slot === "DEF" && !prevDef.has(o.id)).length;
    if (newDef > 1) fail(name, `${newDef} defenders changed at once at ${sh.start}'`);
  });
  const full = r.players.filter(p => p.outAt === undefined && p.inAt === undefined);
  for (const p of full) {
    let w = 0, mx = 0, spell = 0;
    const spells = [];
    r.shifts.forEach(sh => {
      if (sh.on.some(o => o.id === p.id)) { spell += sh.len; w = 0; }
      else { if (spell) spells.push(spell); spell = 0; w += sh.len; mx = Math.max(mx, w); }
    });
    if (spell) spells.push(spell);
    const limit = p.pr === "less" ? maxWait + L : maxWait;
    if (mx > limit) fail(name, `${p.name} waits ${mx}' on the bench (limit ${limit}')`);
    if (p.mins < (r.floorMin || 0)) fail(name, `${p.name} plays only ${p.mins}' (minimum ${r.floorMin}')`);
    if (L >= 5 && spells.some(s => s < 5)) fail(name, `${p.name} has a spell under 5' (${spells.join(", ")})`);
  }
  const g = pr => full.filter(p => p.pr === pr).map(p => p.mins);
  const more = g("more"), normal = g("normal"), less = g("less");
  if (!r.units && more.length && normal.length && Math.min(...more) < Math.min(...normal)) fail(name, `a More player plays less than every Normal player`);
  if (!r.units && less.length && normal.length && Math.max(...less) > Math.max(...normal)) fail(name, `a Less player plays more than the Normal players`);
  if (!r.units && normal.length > 1 && Math.max(...normal) - Math.min(...normal) > L) fail(name, `Normal players differ by ${Math.max(...normal) - Math.min(...normal)}' (max ${L}')`);
  const total = r.shifts.reduce((a, s) => a + s.len, 0);
  if (total !== r.matchLen) fail(name, `shifts add up to ${total}' not ${r.matchLen}'`);
}

const ORDER = ["p5", "p3", "p10", "p4", "p13", "p8", "p7", "p17", "p69", "p18", "p72"];
const rows = [];

async function scenario(name, setup) {
  const page = openPage();
  await wait(50);
  try {
    await setup(page);
    for (let i = 0; i < RUNS; i++) {
      const t = Date.now();
      page.d.querySelector("#generate").click();
      const ms = Date.now() - t;
      const r = stored(page.w).result;
      if (!r) { fail(name, "no plan was made: " + page.d.querySelector("#error").textContent); break; }
      checkPlan(name, r);
      if (ms > 3000) fail(name, `making lineups took ${ms} ms`);
      if (i === 0) {
        const mins = r.players.map(p => p.mins);
        rows.push({ scenario: name, every: r.plan.L + "'", atOnce: r.plan.X, minutes: `${Math.min(...mins)}–${Math.max(...mins)}'`, ms });
      }
    }
  } catch (e) { fail(name, "crashed: " + (e.stack || e)); }
  page.errors.forEach(e => fail(name, "page error: " + e));
  page.close();
}

for (let n = 6; n <= 11; n++) {
  await scenario(`flexible, ${n} outfield`, async p => present(p, ["p1", ...ORDER.slice(0, n)]));
}
for (const n of [8, 9, 10]) {
  await scenario(`units, ${n} outfield`, async p => { present(p, ["p1", ...ORDER.slice(0, n)]); set(p, "#setStyle", "units"); });
}
await scenario("second-half keeper, 9 outfield", async p => { present(p, ["p1", "p23", ...ORDER.slice(0, 9)]); set(p, "#gk2Sel", "p23"); });
await scenario("must-start Добо and Ники", async p => {
  present(p, ["p1", ...ORDER]);
  p.d.querySelector('[data-start="p13"]').click(); p.d.querySelector('[data-start="p18"]').click();
});

// Live match: injury on the pitch at 12', late arrival at 14'
{
  const name = "live match re-plans";
  const page = openPage(); await wait(50);
  try {
    present(page, ["p1", ...ORDER.slice(0, 9)]);
    page.d.querySelector("#generate").click();
    page.d.querySelector("#goLive").click();
    for (let k = 0; k < 12; k++) page.d.querySelector("#lvPlus").click();
    const r0 = stored(page.w).result;
    const cur = r0.shifts.find(x => x.start <= 12 && 12 < x.end);
    const victim = cur.on[0].id;
    page.d.querySelector("#lvInjury").click();
    page.d.querySelector(`[data-pick="${victim}"]`).click();
    await answer(page, true);
    const r1 = stored(page.w).result;
    if (!(r1.events || []).length) fail(name, "injury did not re-plan");
    if (r1.shifts.some(x => x.start >= 12 && x.on.some(o => o.id === victim))) fail(name, "injured player is still in the plan");
    for (let k = 0; k < 2; k++) page.d.querySelector("#lvPlus").click();
    page.d.querySelector("#lvLate").click();
    page.d.querySelector('[data-pick="p18"]').click();
    await answer(page, true);
    const r2 = stored(page.w).result;
    if (!r2.players.some(p => p.id === "p18")) fail(name, "late arrival was not added");
    if (!r2.shifts.some(x => x.on.some(o => o.id === "p18"))) fail(name, "late arrival never plays");
    r2.shifts.forEach(x => { if (x.on.length !== 5) fail(name, `shift ${x.start}' has ${x.on.length} players`); });
    if (r2.shifts.reduce((a, s) => a + s.len, 0) !== r2.matchLen) fail(name, "shifts no longer add up to the match length");
    rows.push({ scenario: name, every: r2.plan.L + "'", atOnce: r2.plan.X, minutes: "-", ms: "-" });
  } catch (e) { fail(name, "crashed: " + (e.stack || e)); }
  page.errors.forEach(e => fail(name, "page error: " + e));
  page.close();
}

console.table(rows);
if (failures.length) {
  console.error(`\nFAILED (${failures.length}):\n- ` + failures.join("\n- "));
  process.exit(1);
}
console.log(`\nAll checks passed (${RUNS} runs per scenario).`);
process.exit(0);
