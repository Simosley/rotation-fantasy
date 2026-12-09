// Rotation board – automated check.
// Loads index.html in a simulated browser (jsdom), makes many plans for different squad sizes and
// modes, runs a live match with an injury and a late arrival, and checks the team's rules.
// Also checks the phone-app parts: offline files and service worker list, manifest and icons,
// change alerts (with a fake clock and a fake AudioContext), resume mid-match, the back button,
// Backup / Restore, the copy fallback and "Working…".
// Usage: npm test            (all scenarios, 3 runs each)
//        RUNS=10 npm test    (more runs per scenario)
// Exit code 0 = all rules hold, 1 = something broke (details printed).

import { JSDOM, VirtualConsole } from "jsdom";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { isDeepStrictEqual, TextEncoder as NodeTextEncoder, TextDecoder as NodeTextDecoder } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const HTML = readFileSync(process.env.PAGE || join(ROOT, "index.html"), "utf8");
const RUNS = +(process.env.RUNS || 3);
const KEY = "sixaside-rotation-v2";
const failures = [];
const fail = (scenario, msg) => failures.push(`${scenario}: ${msg}`);
const check = (scenario, ok, msg) => { if (!ok) fail(scenario, msg); };
const LIVE_KEYS = ["elapsed", "running", "startedAt", "second", "buzzed", "ackAt", "alertAt", "alertCount", "alertLast",
  "warnedAt", "htBeeped", "ftBeeped", "pausedAt", "touchedAt"];

const wait = ms => new Promise(r => setTimeout(r, ms));
const flush = () => wait(0);

/* A page in jsdom. Everything the page script needs at load is stubbed in beforeParse, before it runs:
   matchMedia, scrolling, rAF, TextEncoder/Decoder, a fake clock (window.Date.now), a fake AudioContext that
   starts "suspended" like a real one, vibrate, clipboard, share, execCommand, navigator.audioSession,
   a switchable document.hidden, and on request a fake service worker, a fake screen wake lock,
   another user agent and history entries left by an earlier load (a reload keeps them). */
function openPage({ seed, audioPending = false, clipboard = true, share = false, execCommandResult = true, now,
  sw = false, wakeLock = null, ua = null, history = null } = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push("jsdom: " + (e && e.message || e)));
  const page = { now: now ?? Date.now(), osc: [], vibrations: [], clipboardText: null, shared: [], audio: { pending: audioPending }, errors,
    hidden: false, intervals: [], contexts: [], swListeners: {}, locks: [], audioSession: { type: "auto" } };
  const dom = new JSDOM(HTML, {
    runScripts: "dangerously", url: "http://localhost/", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      if (seed) w.localStorage.setItem(KEY, JSON.stringify(seed));
      if (history) for (const st of history) w.history.pushState(st, "");
      Object.defineProperty(w.document, "hidden", { get: () => page.hidden, configurable: true });
      Object.defineProperty(w.document, "visibilityState", { get: () => page.hidden ? "hidden" : "visible", configurable: true });
      const realSetInterval = w.setInterval.bind(w);           // keep the page's 500-ms step, so the test can run it while hidden
      w.setInterval = (f, ms, ...a) => { page.intervals.push(f); return realSetInterval(f, ms, ...a); };
      w.matchMedia = () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      w.HTMLElement.prototype.scrollIntoView = () => {};
      w.scrollTo = () => {};
      w.requestAnimationFrame = f => { f(); return 0; };
      w.addEventListener("error", e => errors.push("page: " + e.message));
      w.TextEncoder = NodeTextEncoder; w.TextDecoder = NodeTextDecoder;
      w.Date.now = () => page.now;
      class FakeAudioContext {
        constructor() { this.state = "suspended"; this.currentTime = 0; this.destination = {}; page.contexts.push(this); }
        resume() {
          if (page.audio.pending) return new Promise(() => {});           // stays pending (e.g. iPhone after the lock screen)
          return Promise.resolve().then(() => { if (this.state !== "closed") this.state = "running"; });
        }
        suspend() { this.state = "suspended"; return Promise.resolve(); }
        close() { this.state = "closed"; return Promise.resolve(); }
        createBuffer() { return {}; }
        createBufferSource() { return { buffer: null, connect() {}, start() {} }; }
        createGain() { return { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
        createOscillator() {
          const o = { type: "sine", frequency: { value: 440 }, connect() {}, stop() {},
            start(t) { page.osc.push({ hz: o.frequency.value, type: o.type, start: t }); } };
          return o;
        }
      }
      w.AudioContext = FakeAudioContext;
      const def = (k, v) => Object.defineProperty(w.navigator, k, { value: v, configurable: true });
      def("vibrate", p => { page.vibrations.push(p); return true; });
      if (clipboard) def("clipboard", { writeText: t => { page.clipboardText = t; return Promise.resolve(); } });
      if (share) def("share", d => { page.shared.push(d); return Promise.resolve(); });
      def("audioSession", page.audioSession);
      if (ua) def("userAgent", ua);
      if (sw) {
        const reg = { waiting: null, installing: null, addEventListener() {}, update: () => Promise.resolve() };
        def("serviceWorker", { controller: {}, register: () => Promise.resolve(reg), addEventListener: (t, f) => { page.swListeners[t] = f; } });
      }
      if (wakeLock) def("wakeLock", { request: () => {
        if (wakeLock !== "grant") return Promise.reject(new Error("NotAllowedError"));
        const l = { released: false, on: [], addEventListener(t, f) { if (t === "release") l.on.push(f); },
          release() { l.released = true; l.on.forEach(f => f()); return Promise.resolve(); } };
        page.locks.push(l); return Promise.resolve(l);
      } });
      w.document.execCommand = () => execCommandResult;
    }
  });
  const w = dom.window;
  Object.assign(page, {
    w, d: w.document, close: () => w.close(),
    $: s => w.document.querySelector(s),
    advance(ms) { page.now += ms; },
    tick() { w.document.dispatchEvent(new w.Event("visibilitychange")); },     // runs liveStep() now (when visible)
    step() { page.intervals.forEach(f => f()); },                              // runs liveStep() now, also while hidden
    swMessage(data) { page.swListeners.message && page.swListeners.message({ data }); },
    heldLocks: () => page.locks.filter(l => !l.released).length,
    beeps: hz => page.osc.filter(o => o.hz === hz).length,
    tab: () => ["match", "squad", "live"].find(t => !w.document.querySelector("#tab-" + t).hidden),
  });
  return page;
}
// the page finished its start-up script (handlers attached, nothing thrown)
function checkInit(name, page) {
  const g = page.$("#generate");
  check(name, g && typeof g.onclick === "function", "page start-up did not finish (#generate has no handler)");
}
function reportErrors(name, page) { page.errors.forEach(e => fail(name, e)); }

const stored = w => JSON.parse(w.localStorage.getItem(KEY));
function set(page, sel, value) { const e = page.d.querySelector(sel); e.value = value; e.dispatchEvent(new page.w.Event("change")); }
function present(page, ids) {
  page.d.querySelector("#allOut").click();
  for (const id of ids) page.d.querySelector(`[data-att="${id}"]`).click();
}
// The in-page confirmation box: answer it.
async function answer(page, yes = true) { await wait(10); page.d.querySelector(yes ? "#askYes" : "#askNo").click(); await wait(10); }
// Click "Make lineups" and wait until the planner has finished (it runs after a short delay).
async function makeLineups(page) {
  const g = page.$("#generate"), t = performance.now();
  g.click();
  const started = g.disabled && g.textContent === "Working…";
  const limit = t + 5000;
  while (g.disabled || g.textContent !== "Make lineups") {
    if (performance.now() > limit) throw new Error("Make lineups did not finish within 5 s");
    await wait(10);
  }
  return { ms: Math.round(performance.now() - t), started };
}
// clock helpers: elapsed seconds as the page computes it, and moving the fake clock to a given second
function elapsed(page) {
  const lv = stored(page.w).live;
  return lv.elapsed + (lv.running ? (page.now - lv.startedAt) / 1000 : 0);
}
function goTo(page, sec) { page.advance(Math.round((sec - elapsed(page)) * 1000)); page.tick(); }
// shifts that start with a change during play (not at half-time)
function changeStarts(r) {
  const out = [];
  r.shifts.forEach((sh, i) => {
    if (i === 0 || sh.half !== r.shifts[i - 1].half) return;
    const prev = new Set(r.shifts[i - 1].on.map(o => o.id));
    if (sh.on.some(o => !prev.has(o.id)) || sh.on.some(o => o.slot !== (r.shifts[i - 1].on.find(x => x.id === o.id) || o).slot)) out.push(i);
  });
  return out;
}
// Injury / leaving: pick the player and confirm
async function injure(page, id) { page.$("#lvInjury").click(); page.$(`[data-pick="${id}"]`).click(); await answer(page, true); }
const ups = page => ((page.$("#lvNext .sw") || { textContent: "" }).textContent.match(/⬆/g) || []).length;   // "bring on" lines on the card
const halfSecOf = r => r.shifts.filter(x => x.half === 0).reduce((a, x) => a + x.len, 0) * 60;
const b64url = s => Buffer.from(s, "utf8").toString("base64url");
const backupCodeOf = s => "ROTA1:" + b64url(JSON.stringify({ v: 1, squad: s.squad, settings: s.settings, gk: s.gk, gk2: s.gk2 }));
const hasClass = (el, c) => !!el && el.classList.contains(c);
const visibleInPage = el => { for (let e = el; e; e = e.parentElement) if (e.hidden) return false; return !!el; };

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
const speed = {};

/* ---------- 1. Static checks: files on disk ---------- */
{
  const name = "static files";
  // no other websites: no Google Fonts, no http(s) in src=, href= or url(
  check(name, !/fonts\.googleapis|fonts\.gstatic/.test(HTML), "index.html still loads Google Fonts");
  const ext = HTML.match(/(?:\b(?:src|href)\s*=\s*["']?|(?<![\w-])url\(\s*["']?)\s*https?:\/\//gi);
  check(name, !ext, `index.html loads files from other websites: ${ext && ext.join(", ")}`);
  // never alert/confirm/prompt (method calls like deferred.prompt() are fine)
  for (const f of ["index.html", "sw.js"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    const m = src.match(/(?<![.\w])(alert|confirm|prompt)\s*\(/g);
    check(name, !m, `${f} calls ${m && m.join(", ")}: use the in-page ask() dialog`);
  }
  // manifest and icons
  const pngSize = f => { const b = readFileSync(join(ROOT, f)); return b.toString("ascii", 1, 4) === "PNG" ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
  let mf = null;
  try { mf = JSON.parse(readFileSync(join(ROOT, "manifest.webmanifest"), "utf8")); } catch (e) { fail(name, "manifest.webmanifest does not parse: " + e.message); }
  if (mf) {
    check(name, mf.name && mf.short_name, "manifest needs name and short_name");
    check(name, mf.start_url === "./", `manifest start_url is ${mf.start_url}, expected "./"`);
    check(name, mf.display === "standalone", "manifest display should be standalone");
    check(name, mf.id === undefined || (mf.id !== "./" && mf.id !== "/"), `manifest id "${mf.id}" resolves to the origin root`);
    check(name, mf.orientation === undefined, "manifest must not lock the orientation");
    const icons = mf.icons || [];
    const has = (size, purpose) => icons.some(i => i.sizes === size && (i.purpose || "any").split(/\s+/).includes(purpose));
    check(name, has("192x192", "any") && has("512x512", "any") && has("512x512", "maskable"), "manifest needs 192 and 512 'any' icons and a 512 maskable icon");
    for (const i of icons) {
      if (!existsSync(join(ROOT, i.src))) { fail(name, `manifest icon ${i.src} is missing`); continue; }
      const s = pngSize(i.src), want = i.sizes.split("x").map(Number);
      check(name, s && s[0] === want[0] && s[1] === want[1], `${i.src} is ${s && s.join("x")}, manifest says ${i.sizes}`);
    }
  }
  if (existsSync(join(ROOT, "icons/apple-touch-icon.png"))) {
    const s = pngSize("icons/apple-touch-icon.png");
    check(name, s && s[0] === 180 && s[1] === 180, "icons/apple-touch-icon.png must be 180x180");
  } else fail(name, "icons/apple-touch-icon.png is missing");
  // service worker: file list, every local file the page uses, and the cache name hash
  const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
  const fm = sw.match(/const FILES = (\[[\s\S]*?\]);/);
  const FILES = fm ? JSON.parse(fm[1]) : [];
  check(name, FILES.length > 0, "sw.js has no FILES list");
  const onDisk = f => join(ROOT, f === "./" ? "index.html" : f.replace(/^\.\//, ""));
  for (const f of FILES) check(name, existsSync(onDisk(f)), `sw.js lists ${f}, which doesn't exist`);
  const refs = new Set();
  for (const m of HTML.matchAll(/\b(?:href|src)\s*=\s*"([^"]*)"|(?<![\w-])url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
    const u = (m[1] ?? m[2]).trim();
    if (!u || u.startsWith("#") || u.startsWith("data:") || u.includes("${") || /^[a-z]+:/i.test(u)) continue;
    refs.add("./" + u.replace(/^\.\//, ""));
  }
  for (const u of refs) check(name, FILES.includes(u), `index.html uses ${u}, but sw.js doesn't store it for offline use (add it to FILES)`);
  const h = createHash("sha1");
  FILES.filter(f => f !== "./" && f !== "./index.html" && existsSync(onDisk(f))).forEach(f => h.update(readFileSync(onDisk(f))));
  const hash = h.digest("hex").slice(0, 8);
  const cur = (sw.match(/const ASSETS_HASH = "([0-9a-f]*)"/) || [])[1];
  check(name, cur === hash, `update ASSETS_HASH in sw.js to "${hash}" (cached files changed, so phones must fetch them again)`);
  check(name, existsSync(join(ROOT, ".nojekyll")), ".nojekyll is missing (GitHub Pages)");
  rows.push({ scenario: name, every: "-", atOnce: "-", minutes: `${FILES.length} files`, ms: "-" });
}

/* ---------- 2. Plans for every squad size and mode ---------- */
async function scenario(name, setup) {
  const page = openPage();
  await wait(50);
  checkInit(name, page);
  try {
    await setup(page);
    const times = [];
    for (let i = 0; i < RUNS; i++) {
      const { ms } = await makeLineups(page);
      times.push(ms);
      const r = stored(page.w).result;
      if (!r) { fail(name, "no plan was made: " + page.d.querySelector("#error").textContent); break; }
      checkPlan(name, r);
      if (ms > 3000) fail(name, `making lineups took ${ms} ms`);
      if (i === 0) {
        const mins = r.players.map(p => p.mins);
        rows.push({ scenario: name, every: r.plan.L + "'", atOnce: r.plan.X, minutes: `${Math.min(...mins)}–${Math.max(...mins)}'`, ms });
      }
    }
    speed[name] = times;
  } catch (e) { fail(name, "crashed: " + (e.stack || e)); }
  reportErrors(name, page);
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

// Speed: "Make lineups" for 11 outfield players stays under ~300 ms (median of the runs)
{
  const t = (speed["flexible, 11 outfield"] || []).slice().sort((a, b) => a - b);
  const med = t.length ? t[Math.floor(t.length / 2)] : Infinity;
  check("speed", med < 300, `making lineups for 11 outfield players takes ${med} ms (median), should stay under ~300 ms`);
}

/* ---------- 3. Live match: injury on the pitch at 12', late arrival at 14' ---------- */
{
  const name = "live match re-plans";
  const page = openPage(); await wait(50);
  checkInit(name, page);
  try {
    present(page, ["p1", ...ORDER.slice(0, 9)]);
    await makeLineups(page);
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
    check(name, page.$("#lvPick").hidden, "the picker stays open after re-planning");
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
  reportErrors(name, page);
  page.close();
}

/* ---------- 4. Phone-app checks ---------- */
// A state saved by the page itself (squad, settings), used to seed other pages
async function savedState() {
  const page = openPage(); await wait(20);
  page.$("#allIn").click();
  const s = stored(page.w); page.close(); return s;
}
// a page with lineups made for 9 outfield players, on the Live tab
async function livePage(name, opts) {
  const page = openPage(opts); await wait(20);
  checkInit(name, page);
  present(page, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(page);
  page.$("#goLive").click();
  return page;
}
async function kickOff(page) { page.$("#lvGo").click(); await flush(); await flush(); }
async function test(name, fn) {
  let page = null;
  try { page = await fn(); }
  catch (e) { fail(name, "crashed: " + (e.stack || e)); }
  if (page) { reportErrors(name, page); page.close(); }
  rows.push({ scenario: name, every: "-", atOnce: "-", minutes: "-", ms: "-" });
}

// Old saved data loads; new fields get defaults
await test("old saved data loads", async () => {
  const name = "old saved data loads";
  const s = await savedState();
  delete s.settings.sound; delete s.ui;
  s.live = { elapsed: 0, running: false, startedAt: null, second: false, buzzed: -1 };
  const page = openPage({ seed: s }); await wait(20);
  checkInit(name, page);
  check(name, page.$("#setSound").value === "1", "Sound alerts doesn't show On for old data");
  page.$("#allIn").click();                                    // any change saves the migrated state
  const s2 = stored(page.w);
  check(name, s2.settings.sound === true, "settings.sound did not default to true");
  check(name, s2.ui && s2.ui.installDismissed === false, "ui.installDismissed did not default to false");
  check(name, s2.live && LIVE_KEYS.every(k => k in s2.live), `state.live is missing ${LIVE_KEYS.filter(k => !(k in (s2.live || {}))).join(", ")}`);
  check(name, isDeepStrictEqual(s2.squad, s.squad), "the squad changed while loading");
  return page;
});

// Alerts: 30-s warning, Change now with flash and Done, 3 beeps, up to 3 repeats
await test("change alerts", async () => {
  const name = "change alerts";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, c = changeStarts(r), first = r.shifts[c[0]].start;
  goTo(page, first * 60 - 30);
  check(name, page.beeps(2000) === 1, `expected one warning beep 30 s before the change, got ${page.beeps(2000)}`);
  check(name, !hasClass(page.$("#lvNext"), "now"), "Change now shows before the change");
  goTo(page, first * 60);
  check(name, hasClass(page.$("#lvNext"), "now") && hasClass(page.$("#lvNext"), "flash"), "the card doesn't show a flashing Change now");
  check(name, !!page.$("#lvDone"), "no Done button on the Change now card");
  check(name, page.beeps(2600) === 3, `expected 3 beeps at the change, got ${page.beeps(2600)}`);
  check(name, page.vibrations.length === 1, "no vibration with the change");
  const doneEl = page.$("#lvDone");
  page.advance(31000); page.tick();
  check(name, page.beeps(2600) === 6, `expected a repeat after 30 s, got ${page.beeps(2600) / 3} rounds`);
  for (let k = 0; k < 5; k++) { page.advance(31000); page.tick(); }
  check(name, page.beeps(2600) === 12, `expected 4 rounds at most (1 + 3 repeats), got ${page.beeps(2600) / 3}`);
  check(name, !hasClass(page.$("#lvNext"), "flash"), "the card still flashes after the last repeat");
  check(name, page.$("#lvDone") === doneEl, "the Done button was rebuilt (a tap on it could be lost)");
  check(name, /Next change at|No more changes/.test(page.$("#lvNext").textContent), "no next-change line under Change now");
  const done = page.$("#lvDone"); done.click();
  check(name, !hasClass(page.$("#lvNext"), "now"), "Change now stays after Done");
  const n = page.osc.length;
  page.advance(45000); page.tick();
  check(name, !hasClass(page.$("#lvNext"), "now"), "Change now came back 45 s after Done");
  check(name, page.osc.length === n, "beeps after Done");
  return page;
});

// A beep that couldn't play (sound still locked) isn't counted; it plays on the next tap
await test("suspended sound", async () => {
  const name = "suspended sound";
  const page = await livePage(name, { audioPending: true });
  await kickOff(page);
  const r = stored(page.w).result, first = r.shifts[changeStarts(r)[0]].start;
  goTo(page, first * 60 + 2);
  check(name, hasClass(page.$("#lvNext"), "now"), "no Change now card while sound is locked");
  check(name, stored(page.w).live.alertCount === 0, "a round was counted although no sound played");
  check(name, page.osc.length === 0, "sound played while the audio context was suspended");
  page.advance(40000); page.tick();
  check(name, stored(page.w).live.alertCount === 0, "rounds counted while sound is locked");
  page.audio.pending = false;
  page.d.body.click();                                         // first tap anywhere
  await flush(); await flush();
  check(name, page.beeps(2600) === 3, `expected one round after the tap, got ${page.beeps(2600)} beeps`);
  check(name, stored(page.w).live.alertCount === 1, `alertCount is ${stored(page.w).live.alertCount} after the tap, expected 1`);
  return page;
});

// Test sound plays on the first tap
await test("test sound", async () => {
  const name = "test sound";
  const page = openPage(); await wait(20);
  checkInit(name, page);
  page.$("#testSound").click();
  await flush(); await flush();
  check(name, page.beeps(2600) === 3, `Test sound played ${page.beeps(2600)} beeps on the first tap, expected 3`);
  return page;
});

// Alerts while on another tab: banner, and the half-time pause still happens
await test("alerts on other tabs", async () => {
  const name = "alerts on other tabs";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, first = r.shifts[changeStarts(r)[0]].start, hs = halfSecOf(r);
  page.$('[data-tab="match"]').click();
  check(name, page.tab() === "match", "Match tab didn't open");
  check(name, !page.$("#banner").hidden && /next change/.test(page.$("#banner").textContent), "no clock banner on the Match tab while the clock runs");
  const bannerBtn = page.$("#banner button"), t1 = bannerBtn.textContent;
  page.advance(2000); page.tick();
  check(name, page.$("#banner button") === bannerBtn && page.$("#banner button").textContent !== t1, "the clock banner's button is rebuilt every second (a tap on it could be lost)");
  goTo(page, first * 60 + 1);
  check(name, !page.$("#banner").hidden && /Change now/.test(page.$("#banner").textContent), "no Change now banner on the Match tab");
  page.$("#banner button").click();
  check(name, page.tab() === "live", "the banner didn't open Live");
  page.$("#lvDone").click();
  page.$('[data-tab="squad"]').click();
  const low = page.beeps(2000);
  goTo(page, hs + 5);
  const lv = stored(page.w).live;
  check(name, lv.running === false && lv.elapsed === hs, `clock didn't pause at half-time on the Squad tab (running ${lv.running}, ${lv.elapsed} s)`);
  check(name, lv.htBeeped === true, "no half-time beep on the Squad tab");
  check(name, page.beeps(2000) - low === 2, `expected two long half-time beeps, got ${page.beeps(2000) - low}`);
  check(name, !page.$("#banner").hidden && /Half-time/.test(page.$("#banner").textContent), "no Half-time banner on the Squad tab");
  // clock moved back from half-time: the half-time beep is armed again
  page.$('[data-tab="live"]').click();
  page.$("#lvMinus").click();
  await kickOff(page);
  const low2 = page.beeps(2000);
  goTo(page, hs + 5);
  check(name, page.beeps(2000) - low2 === 2, `after moving the clock back from half-time, expected two long beeps at half-time again, got ${page.beeps(2000) - low2}`);
  return page;
});

// Full time with the last change not acknowledged: nothing stays stuck
await test("full time without Done", async () => {
  const name = "full time without Done";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, c = changeStarts(r), hs = halfSecOf(r), end = r.matchLen * 60;
  goTo(page, hs + 1);                                          // pauses at half-time
  page.$("#lvGo").click(); await flush();                      // start the 2nd half
  const hi = page.beeps(2600);
  goTo(page, hs + 20);
  check(name, !hasClass(page.$("#lvNext"), "now") && page.beeps(2600) === hi, "the half-time changes came back as Change now after Start 2nd half");
  const last = r.shifts[c[c.length - 1]].start;
  goTo(page, last * 60 + 10);
  check(name, hasClass(page.$("#lvNext"), "now"), "the last change isn't shown as Change now");
  const low = page.beeps(2000);
  goTo(page, end + 5);
  const lv = stored(page.w).live;
  check(name, lv.running === false && lv.elapsed === end, "clock didn't stop at full time");
  check(name, lv.ftBeeped === true, "no full-time beep");
  check(name, page.beeps(2000) - low === 2, `expected two long full-time beeps, got ${page.beeps(2000) - low}`);
  check(name, !hasClass(page.$("#lvNext"), "now"), "Change now still shows after full time");
  page.$('[data-tab="match"]').click();
  check(name, page.$("#banner").hidden, `banner still shows after full time: "${page.$("#banner").textContent}"`);
  return page;
});

// Re-plan in the first minute of a shift, after Done: the replacement is a new Change now
await test("re-plan at a shift's start", async () => {
  const name = "re-plan at a shift's start";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, c = changeStarts(r);
  const i2 = c.find(i => r.shifts[i].half === 0 && i > c[0]) ?? c[1];
  const sh = r.shifts[i2], prevIds = new Set(r.shifts[i2 - 1].on.map(o => o.id));
  goTo(page, sh.start * 60 + 5);
  check(name, hasClass(page.$("#lvNext"), "now"), `no Change now at ${sh.start}'`);
  page.$("#lvDone").click();
  check(name, !hasClass(page.$("#lvNext"), "now"), "Done didn't clear the card");
  goTo(page, sh.start * 60 + 40);
  const victim = sh.on.find(o => prevIds.has(o.id)) || sh.on[0];
  const vname = r.players.find(p => p.id === victim.id).name;
  const before = page.beeps(2600);
  page.$("#lvInjury").click();
  page.$(`[data-pick="${victim.id}"]`).click();
  await answer(page, true);
  check(name, hasClass(page.$("#lvNext"), "now"), "the replacement isn't shown as Change now");
  check(name, page.$("#lvNext").textContent.includes("⬇ " + vname), `the card doesn't take ${vname} off: "${page.$("#lvNext").textContent}"`);
  check(name, page.beeps(2600) - before === 3, `expected one round of beeps for the replacement, got ${page.beeps(2600) - before} beeps`);
  check(name, ups(page) === 1, `the card should bring on exactly one player (the change was made), got: "${page.$("#lvNext .sw").textContent}"`);
  const now5 = new Set(stored(page.w).result.shifts[i2].on.map(o => o.id));
  const kept = sh.on.filter(o => o.id !== victim.id);
  check(name, kept.every(o => now5.has(o.id)), "the four players on the pitch aren't all kept after the re-plan");
  return page;
});

// Clock moved back after a change was superseded: no re-alert for the older change
await test("clock moved back", async () => {
  const name = "clock moved back";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, c = changeStarts(r);
  const a = r.shifts[c[0]].start, b = r.shifts[c[1]].start;
  goTo(page, a * 60 + 5);                                      // first change alerts, never Done
  goTo(page, b * 60 + 5);                                      // the next change supersedes it
  check(name, page.$("#lvNext").textContent.includes(`Change now · ${b}'`), "the newer change isn't the one shown");
  const n = page.osc.length;
  page.$("#lvMinus").click();
  check(name, !hasClass(page.$("#lvNext"), "now"), "moving the clock back shows the older change again");
  page.tick();
  check(name, page.osc.length === n, "moving the clock back beeps again");
  return page;
});

// Sound Off: no beeps, the card still shows, rounds still counted; muting never marks the plan stale
await test("sound off", async () => {
  const name = "sound off";
  const page = await livePage(name);
  set(page, "#setSound", "0");
  check(name, stored(page.w).stale === false, "switching sound off marked the plan out of date");
  page.$("#lvSound").click(); page.$("#lvSound").click();      // Live row toggle: on, then off again
  check(name, stored(page.w).stale === false && stored(page.w).settings.sound === false, "the Live sound toggle changed the plan or didn't switch");
  await kickOff(page);
  const r = stored(page.w).result, first = r.shifts[changeStarts(r)[0]].start;
  goTo(page, first * 60 + 1);
  check(name, hasClass(page.$("#lvNext"), "now"), "no Change now card with sound off");
  check(name, page.osc.length === 0, "beeps with sound off");
  check(name, stored(page.w).live.alertCount >= 1, "rounds not counted with sound off");
  check(name, page.vibrations.length === 1, "no vibration with sound off");
  return page;
});

// Resume mid-match opens Live; a match left for hours is settled quietly
await test("resume mid-match", async () => {
  const name = "resume mid-match";
  const src = openPage(); await wait(20);
  present(src, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(src);
  const s = stored(src.w); src.close();
  const now = Date.now();
  const live = { elapsed: 0, running: true, startedAt: now - 12 * 60 * 1000, second: false, buzzed: -1, ackAt: -1, alertAt: -1,
    alertCount: 0, alertLast: 0, warnedAt: -1, htBeeped: false, ftBeeped: false, pausedAt: 0, touchedAt: now };
  const page = openPage({ seed: { ...s, live }, now }); await wait(20);
  checkInit(name, page);
  check(name, page.tab() === "live", "didn't open on the Live tab");
  check(name, page.$("#lvClock").textContent >= "12:00", `clock shows ${page.$("#lvClock").textContent}, expected 12:00 or more`);
  check(name, page.w.history.state && page.w.history.state.tab === "live", "history isn't on Live");
  reportErrors(name, page); page.close();
  const old = now - 5 * 3600 * 1000;
  const stale = openPage({ seed: { ...s, live: { ...live, startedAt: old, touchedAt: old } }, now }); await wait(20);
  checkInit(name, stale);
  check(name, stale.tab() === "match", "an old match opened on Live");
  check(name, stale.osc.length === 0, "an old match beeped");
  check(name, stored(stale.w).live.running === false, "an old match is still running");
  check(name, stale.$("#banner").hidden, "an old match shows a banner");
  return stale;
});

// Back button: bounded history, closes boxes first
await test("back button", async () => {
  const name = "back button";
  const back = async page => { const p = new Promise(r => page.w.addEventListener("popstate", () => setTimeout(r, 0), { once: true })); page.w.history.back(); await p; await wait(5); };
  const page = openPage(); await wait(20);
  checkInit(name, page);
  page.$('[data-tab="squad"]').click();
  page.$('[data-tab="live"]').click();
  await back(page);
  check(name, page.tab() === "match", `Back from Live (after Squad) went to ${page.tab()}, expected Match`);
  check(name, page.w.history.state && page.w.history.state.tab === "match", "history isn't on the Match entry");
  // delete confirmation in Squad
  page.$('[data-tab="squad"]').click();
  const n = page.d.querySelectorAll(".prow").length;
  page.$("[data-del]").click();
  await wait(5);
  check(name, !page.$("#askBack").hidden, "the delete confirmation didn't open");
  await back(page);
  check(name, page.$("#askBack").hidden, "Back didn't close the confirmation");
  check(name, page.tab() === "squad", "Back with a confirmation open left the Squad tab");
  const saved = stored(page.w);
  check(name, page.d.querySelectorAll(".prow").length === n && (!saved || saved.squad.length === n), "Back removed the player");
  await back(page);
  check(name, page.tab() === "match", "Back from Squad didn't go to Match");
  reportErrors(name, page); page.close();
  // Injury picker on a page that reopened on Live
  const src = openPage(); await wait(20);
  present(src, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(src);
  const s = stored(src.w); src.close();
  const now = Date.now();
  const live = { elapsed: 0, running: true, startedAt: now - 7 * 60 * 1000, second: false, buzzed: -1, touchedAt: now };
  const res = openPage({ seed: { ...s, live }, now }); await wait(20);
  check(name, res.tab() === "live", "didn't reopen on Live");
  res.$("#lvInjury").click();
  check(name, !res.$("#lvPick").hidden, "the Injury picker didn't open");
  await back(res);
  check(name, res.$("#lvPick").hidden, "Back didn't close the Injury picker");
  check(name, res.tab() === "live", "Back with the picker open left Live");
  return res;
});

// Backup / Restore: round trip with Cyrillic names, string and number shirt numbers; bad text changes nothing
await test("backup and restore", async () => {
  const name = "backup and restore";
  const A = openPage(); await wait(20);
  checkInit(name, A);
  A.$('[data-tab="squad"]').click();
  const nameIn = A.d.querySelector('.prow[data-id="p4"] .name'); nameIn.value = "Пешо Тестов"; nameIn.dispatchEvent(new A.w.Event("input", { bubbles: true }));
  const numIn = A.d.querySelector('.prow[data-id="p8"] .num'); numIn.value = "9"; numIn.dispatchEvent(new A.w.Event("input", { bubbles: true }));
  A.$("#addPlayer").click();
  set(A, "#setForm", "2-2-1");
  A.$("#backup").click(); await flush(); await flush();
  const code = A.clipboardText || "";
  check(name, /^ROTA1:[A-Za-z0-9_-]+$/.test(code), `backup code looks wrong: ${code.slice(0, 40)}`);
  const sA = stored(A.w);
  reportErrors(name, A); A.close();

  const B = openPage(); await wait(20);
  B.$('[data-tab="squad"]').click();
  const nb = B.d.querySelector('.prow[data-id="p5"] .name'); nb.value = "Someone"; nb.dispatchEvent(new B.w.Event("input", { bubbles: true }));
  const before = stored(B.w);
  const paste = async text => {
    B.$("#restore").click();
    B.$("#tbText").value = text; B.$("#tbText").dispatchEvent(new B.w.Event("input", { bubbles: true }));
    B.$("#tbOk").click(); await wait(10);
  };
  for (const bad of ["hello", "ROTA1:@@@", "ROTA1:" + b64url(JSON.stringify({ v: 2, squad: sA.squad })),
    "ROTA1:" + b64url(JSON.stringify({ v: 1, squad: [{ id: 'a" onclick="x', num: 1, name: "X", pos: "FWD", alt: [], pr: "normal" }] })),
    "ROTA1:" + code.slice(6, 30)]) {
    await paste(bad);
    check(name, hasClass(B.$("#tbNote"), "bad") && B.$("#tbNote").textContent.length > 5, `no error shown for "${bad.slice(0, 30)}"`);
    check(name, B.$("#askBack").hidden, `a confirmation opened for bad text "${bad.slice(0, 30)}"`);
    check(name, isDeepStrictEqual(stored(B.w).squad, before.squad), `bad text "${bad.slice(0, 30)}" changed the squad`);
    B.$("#tbCancel").click(); await wait(5);
    check(name, B.$("#textBox").hidden, "Cancel didn't close the text box");
  }
  B.$("#restore").click();                                     // a code wrapped over two lines still reads
  B.$("#tbText").value = code.slice(0, 25) + "\n" + code.slice(25) + "\nthanks"; B.$("#tbText").dispatchEvent(new B.w.Event("input", { bubbles: true }));
  check(name, /^14 players: /.test(B.$("#tbNote").textContent), `a wrapped code isn't read: "${B.$("#tbNote").textContent}"`);
  B.$("#tbCancel").click(); await wait(5);
  await paste(`Here's the squad backup:\n${code}\nKeep it safe!`);
  check(name, /^14 players: /.test(B.$("#tbNote").textContent), `preview says "${B.$("#tbNote").textContent}"`);
  check(name, !B.$("#askBack").hidden, "Restore didn't ask for confirmation");
  await answer(B, true);
  const sB = stored(B.w);
  check(name, isDeepStrictEqual(sB.squad, sA.squad), "the restored squad differs from the backup");
  check(name, isDeepStrictEqual(sB.settings, sA.settings), "the restored settings differ from the backup");
  check(name, B.$("#textBox").hidden, "the text box stays open after restoring");
  check(name, B.d.querySelector('.prow[data-id="p4"] .name').value === "Пешо Тестов", "the squad list wasn't redrawn");
  return B;
});

// Copy fallback: never says "Copied" when it didn't work; shows a box to copy by hand
await test("copy fallback", async () => {
  const name = "copy fallback";
  const page = openPage({ clipboard: false, execCommandResult: false }); await wait(20);
  checkInit(name, page);
  present(page, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(page);
  page.$("#copy").click(); await flush();
  check(name, !/Copied/.test(page.$("#toast").textContent), "says Copied although copying failed");
  check(name, visibleInPage(page.$("#textBox")), "the copy-by-hand box isn't visible");
  check(name, page.$("#tbText").value.includes("Lineups") && page.$("#tbText").readOnly, "the box doesn't hold the plan text");
  page.$("#tbCancel").click();
  check(name, page.$("#textBox").hidden, "Close didn't close the box");
  return page;
});
await test("copy works", async () => {
  const name = "copy works";
  const page = openPage({ execCommandResult: true }); await wait(20);
  present(page, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(page);
  page.$("#copy").click(); await flush();
  check(name, /Copied/.test(page.$("#toast").textContent) && (page.clipboardText || "").includes("Lineups"), "copying to the clipboard didn't say Copied");
  check(name, !page.$("#share"), "Share shows although this phone can't share");
  return page;
});
await test("share", async () => {
  const name = "share";
  const page = openPage({ share: true }); await wait(20);
  present(page, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(page);
  check(name, !!page.$("#share"), "no Share button although the phone can share");
  page.$("#share").click(); await flush();
  check(name, page.shared.length === 1 && page.shared[0].text.includes("Lineups"), "Share didn't send the plan text");
  return page;
});

// Working…
await test("working label", async () => {
  const name = "working label";
  const page = openPage(); await wait(20);
  present(page, ["p1", ...ORDER.slice(0, 11)]);
  const { started } = await makeLineups(page);
  check(name, started, "Make lineups didn't show Working… and disable itself while planning");
  const g = page.$("#generate");
  check(name, g.textContent === "Make lineups" && !g.disabled && !g.hasAttribute("aria-busy"), "Make lineups didn't come back after planning");
  check(name, !!stored(page.w).result, "no plan was made");
  return page;
});

/* ---------- 5. Review fixes (01-04): first-minute re-plans, missed beeps, history, restore, settings ---------- */
// a saved plan for 9 outfield players, to seed pages with a match in progress
async function savedPlan() {
  const src = openPage(); await wait(20);
  present(src, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(src);
  const s = stored(src.w); src.close(); return s;
}
const liveAt = (now, o = {}) => ({ elapsed: 0, running: true, startedAt: now, second: false, buzzed: -1, ackAt: -1, alertAt: -1,
  alertCount: 0, alertLast: 0, warnedAt: -1, htBeeped: false, ftBeeped: false, pausedAt: 0, touchedAt: now, ...o });

// Injury in the very first minute of the match: the replacement is "Change now", the four others stay
await test("injury at 0:30", async () => {
  const name = "injury at 0:30";
  const page = await livePage(name);
  await kickOff(page);
  goTo(page, 30);
  const r = stored(page.w).result, five = r.shifts[0].on, victim = five[1].id;
  const vname = r.players.find(p => p.id === victim).name;
  const before = page.beeps(2600);
  await injure(page, victim);
  const r1 = stored(page.w).result, now5 = new Set(r1.shifts[0].on.map(o => o.id));
  check(name, hasClass(page.$("#lvNext"), "now"), `no Change now after an injury at 0:30: "${page.$("#lvNext").textContent}"`);
  check(name, ups(page) === 1 && page.$("#lvNext").textContent.includes("⬇ " + vname), `the card should bring on one player for ${vname}: "${(page.$("#lvNext .sw") || page.$("#lvNext")).textContent}"`);
  check(name, five.filter(o => o.id !== victim).every(o => now5.has(o.id)) && !now5.has(victim), "the four players on the pitch aren't all kept");
  check(name, page.beeps(2600) - before === 3, `expected one round of beeps, got ${page.beeps(2600) - before}`);
  // results card and group-chat text show the injury and the replacement
  const subId = r1.shifts[0].on.find(o => !five.some(x => x.id === o.id));
  const sub = subId ? r1.players.find(p => p.id === subId.id).name : "?";
  page.$('[data-tab="match"]').click();
  const card = page.d.querySelector("#results .shift .changes").textContent;
  check(name, card.includes("Starting five") && card.includes("off (injury)") && card.includes(`⬆ ${sub}`), `the first card doesn't show the replacement: "${card}"`);
  page.$("#copy").click(); await flush();
  const txt = page.clipboardText || "";
  check(name, txt.includes(`⬆️ ${sub} on, ⬇️ ${vname} off`) && txt.includes("off (injury)"), "the group-chat text doesn't show the replacement");
  return page;
});

// Injury in the first minute of the second half: the half-time changes were made; plan from that five
await test("injury at half-time + 30 s", async () => {
  const name = "injury at half-time + 30 s";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, hs = halfSecOf(r), h2 = r.shifts.findIndex(x => x.half === 1);
  goTo(page, hs + 1);
  page.$("#lvGo").click(); await flush();                      // Start 2nd half
  goTo(page, hs + 30);
  const five = r.shifts[h2].on, victim = five[0].id, vname = r.players.find(p => p.id === victim).name;
  const before = page.beeps(2600);
  await injure(page, victim);
  const r1 = stored(page.w).result, now5 = new Set(r1.shifts[h2].on.map(o => o.id));
  check(name, hasClass(page.$("#lvNext"), "now"), `no Change now after an injury at half-time + 30 s: "${page.$("#lvNext").textContent}"`);
  check(name, ups(page) === 1 && page.$("#lvNext").textContent.includes("⬇ " + vname), `the card should bring on one player for ${vname}: "${(page.$("#lvNext .sw") || page.$("#lvNext")).textContent}"`);
  check(name, five.filter(o => o.id !== victim).every(o => now5.has(o.id)) && !now5.has(victim), "the four players really on the pitch aren't all kept");
  check(name, page.beeps(2600) - before === 3, `expected one round of beeps, got ${page.beeps(2600) - before}`);
  // the results card still shows the half-time changes, then the injury and the replacement
  const firstHalf = new Set(r.shifts[h2 - 1].on.map(o => o.id)), htIns = five.filter(o => !firstHalf.has(o.id)).length;
  page.$('[data-tab="match"]').click();
  const card = page.d.querySelectorAll("#results .shift .changes")[h2].textContent;
  check(name, card.includes("Half-time.") && card.includes("off (injury)") && (card.match(/⬆/g) || []).length === htIns + 1,
    `the second-half card doesn't show the ${htIns} half-time changes and the replacement: "${card}"`);
  page.$("#copy").click(); await flush();
  const txt = page.clipboardText || "";
  const block = txt.slice(txt.indexOf(`⏱ ${r.shifts[h2].start}'`)).split("\n\n")[0];
  check(name, block.includes("off (injury)") && block.includes(`⬇️ ${vname} off`) && (block.match(/⬆️/g) || []).length === htIns + 1,
    `the group-chat text for ${r.shifts[h2].start}' doesn't show the half-time changes and the replacement: ${block}`);
  return page;
});

// A half-time or full-time beep that couldn't play (no tap since a reload) plays on the next tap
await test("missed half-time beep", async () => {
  const name = "missed half-time beep";
  const s = await savedPlan(), hs = halfSecOf(s.result), now = Date.now();
  const page = openPage({ seed: { ...s, live: liveAt(now, { elapsed: hs - 20 }) }, now }); await wait(20);
  checkInit(name, page);
  page.advance(25000); page.tick();
  const lv = stored(page.w).live;
  check(name, lv.running === false && lv.elapsed === hs && lv.htBeeped === false, "expected a half-time pause with the beep still to play");
  check(name, page.osc.length === 0, "a beep played before any tap");
  page.d.body.click(); await flush(); await flush();
  check(name, page.beeps(2000) === 2, `expected two long beeps after the tap, got ${page.beeps(2000)}`);
  check(name, stored(page.w).live.htBeeped === true, "htBeeped not set after the beep played");
  return page;
});

// Nothing is counted while the page is hidden; the beep plays when it's visible again. Half-time beep: 60 s at most.
await test("hidden page", async () => {
  const name = "hidden page";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, first = r.shifts[changeStarts(r)[0]].start, hs = halfSecOf(r);
  page.hidden = true;
  page.advance(Math.round((first * 60 + 2 - elapsed(page)) * 1000)); page.step();
  check(name, page.beeps(2600) === 0 && stored(page.w).live.alertCount === 0, "a change round played or was counted while the page was hidden");
  page.hidden = false; page.tick();
  check(name, page.beeps(2600) === 3 && stored(page.w).live.alertCount === 1, `expected one round when visible again, got ${page.beeps(2600)} beeps`);
  page.$("#lvDone").click();
  // half-time while hidden: back after more than a minute → given up
  page.hidden = true;
  page.advance(Math.round((hs + 1 - elapsed(page)) * 1000)); page.step();
  check(name, stored(page.w).live.running === false && stored(page.w).live.htBeeped === false, "half-time pause while hidden went wrong");
  const low = page.beeps(2000);
  page.advance(61000); page.step();
  page.hidden = false; page.tick();
  check(name, page.beeps(2000) === low, "the half-time beep played more than a minute late");
  // clock moved back to 24' and run to half-time again, hidden, back within the minute: the beep plays then
  page.$("#lvMinus").click();
  await kickOff(page);
  page.hidden = true;
  page.advance(Math.round((hs + 1 - elapsed(page)) * 1000)); page.step();
  page.advance(20000); page.step();
  page.hidden = false; page.tick();
  check(name, page.beeps(2000) - low === 2, `half-time while hidden, visible again within a minute: expected two long beeps, got ${page.beeps(2000) - low}`);
  return page;
});

// No repeat in the last 40 s of a shift (it would run into the next warning)
await test("no repeat near the next change", async () => {
  const name = "no repeat near the next change";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result, sh = r.shifts[changeStarts(r)[0]];
  goTo(page, sh.start * 60 + 1);
  check(name, page.beeps(2600) === 3, "no first round");
  goTo(page, sh.end * 60 - 35);
  check(name, page.beeps(2600) === 3, `a repeat played 35 s before the next change (${page.beeps(2600) / 3} rounds)`);
  return page;
});

// Pausing counts as touching the match: a long pause after kick-off isn't settled as old
await test("pause keeps the match", async () => {
  const name = "pause keeps the match";
  const page = await livePage(name);
  const t0 = page.now;
  await kickOff(page);
  goTo(page, 10 * 60);
  page.$("#lvGo").click();                                      // Pause at 10'
  const later = openPage({ seed: stored(page.w), now: t0 + 10 * 60000 + (2 * 60 + 55) * 60000 }); await wait(20);
  check(name, later.tab() === "live" && stored(later.w).live.ackAt !== 9999, "a match paused under 3 hours ago was settled as old");
  reportErrors(name, later); later.close();
  return page;
});

// A settled old match that is restarted alerts again; a match kept in memory is settled when shown again
await test("old match restarted", async () => {
  const name = "old match restarted";
  const s = await savedPlan(), now = Date.now(), old = now - 5 * 3600 * 1000;
  const page = openPage({ seed: { ...s, live: liveAt(old) }, now }); await wait(20);
  checkInit(name, page);
  check(name, page.tab() === "match" && stored(page.w).live.ackAt === 9999, "the old match wasn't settled");
  page.$('[data-tab="live"]').click();
  await kickOff(page);                                          // Resume, from half-time where it was settled
  const r = stored(page.w).result, nx = changeStarts(r).find(i => r.shifts[i].start * 60 > elapsed(page));
  goTo(page, r.shifts[nx].start * 60 + 1);
  check(name, hasClass(page.$("#lvNext"), "now") && page.beeps(2600) === 3, "a restarted old match doesn't alert");
  const n = page.osc.length;
  page.advance(4 * 3600 * 1000); page.tick();
  check(name, stored(page.w).live.ackAt === 9999 && stored(page.w).live.running === false, "not settled when shown again after 4 hours");
  check(name, page.osc.length === n, "beeps when an old match was shown again");
  return page;
});

// Update banner: never during a match (running, paused or half-time); shown after full time
await test("update banner", async () => {
  const name = "update banner";
  const page = await livePage(name, { sw: true }); await wait(10);
  await kickOff(page);
  page.swMessage({ type: "update-ready" });
  page.$('[data-tab="match"]').click(); page.tick();
  check(name, !/New version/.test(page.$("#banner").textContent), "update banner while the clock runs");
  page.$('[data-tab="live"]').click();
  goTo(page, 3 * 60);
  page.$("#lvGo").click();                                      // Pause mid-match
  page.$('[data-tab="match"]').click(); page.tick();
  check(name, !/New version/.test(page.$("#banner").textContent), "update banner while the match is paused");
  page.$('[data-tab="live"]').click();
  const r = stored(page.w).result, hs = halfSecOf(r), end = r.matchLen * 60;
  await kickOff(page);
  goTo(page, hs + 1);
  page.$('[data-tab="squad"]').click(); page.tick();
  check(name, !/New version/.test(page.$("#banner").textContent), "update banner at half-time");
  page.$('[data-tab="live"]').click();
  await kickOff(page);
  goTo(page, end + 5);
  page.$('[data-tab="match"]').click(); page.tick();
  check(name, /New version/.test(page.$("#banner").textContent), `no update banner after full time: "${page.$("#banner").textContent}"`);
  return page;
});

// Screen wake lock: held while running and through half-time, released when paused; the status row says so
await test("screen wake lock", async () => {
  const name = "screen wake lock";
  const page = await livePage(name, { wakeLock: "grant" });
  await kickOff(page); await flush();
  check(name, page.heldLocks() === 1 && /Screen stays on/.test(page.$("#lvScreen").textContent), `no wake lock while running: "${page.$("#lvScreen").textContent}"`);
  const r = stored(page.w).result, hs = halfSecOf(r);
  goTo(page, hs + 1); await flush();
  check(name, page.heldLocks() === 1 && /Screen stays on/.test(page.$("#lvScreen").textContent), "the screen lock was released at half-time");
  await kickOff(page);                                          // Start 2nd half
  goTo(page, hs + 120);
  page.$("#lvGo").click(); await flush();                      // Pause
  check(name, page.heldLocks() === 0 && /only work while this screen is on/.test(page.$("#lvScreen").textContent), "the screen lock is still held after Pause");
  const no = await livePage(name, { wakeLock: "deny" });
  await kickOff(no); await flush();
  check(name, /may lock its screen/.test(no.$("#lvScreen").textContent), `no warning when the screen can't be kept on: "${no.$("#lvScreen").textContent}"`);
  reportErrors(name, no); no.close();
  return page;
});

// Sound alerts Off leaves the phone's audio alone; switching it on during the match takes it
await test("sound off keeps the phone's audio", async () => {
  const name = "sound off keeps the phone's audio";
  const page = await livePage(name);
  set(page, "#setSound", "0");
  await kickOff(page);
  page.d.body.click(); await flush();
  check(name, page.audioSession.type !== "playback", "Kick off took the audio session with Sound alerts off");
  check(name, page.contexts.length === 0, "an AudioContext was started with Sound alerts off");
  page.$("#lvSound").click(); await flush(); await flush();
  check(name, page.audioSession.type === "playback" && page.contexts.some(c => c.state === "running"), "switching sound on during the match didn't start it");
  page.$("#lvSound").click();
  check(name, page.audioSession.type !== "playback", "switching sound off didn't give the audio back");
  return page;
});

// A reload keeps the history: no extra Back steps
await test("history after a reload", async () => {
  const name = "history after a reload";
  const s = await savedPlan(), now = Date.now();
  const seed = { ...s, live: liveAt(now - 60000) };
  const page = openPage({ seed, now, history: [{ tab: "live" }] }); await wait(20);
  checkInit(name, page);
  check(name, page.w.history.length === 2 && page.tab() === "live" && page.w.history.state.tab === "live",
    `a reload on Live added history entries (length ${page.w.history.length}, tab ${page.tab()})`);
  reportErrors(name, page); page.close();
  const sq = openPage({ history: [{ tab: "squad" }] }); await wait(20);
  check(name, sq.w.history.length === 2 && sq.tab() === "squad", `a reload on Squad: length ${sq.w.history.length}, tab ${sq.tab()}`);
  reportErrors(name, sq); sq.close();
  // reloaded with a box open: its entry is left, and Back then goes to Match
  const md = openPage({ seed, now, history: [{ tab: "live" }, { tab: "live", modal: true }] }); await wait(40);
  check(name, md.tab() === "live" && md.w.history.state && md.w.history.state.tab === "live" && !md.w.history.state.modal, "reload with a box open: not on the Live entry");
  const p = new Promise(r => md.w.addEventListener("popstate", () => setTimeout(r, 0), { once: true }));
  md.w.history.back(); await p; await wait(5);
  check(name, md.tab() === "match", `Back after a reload with a box open went to ${md.tab()}`);
  return md;
});

// A tab tap with the Injury picker open closes it and keeps the history in step
await test("tab tap with the picker open", async () => {
  const name = "tab tap with the picker open";
  const page = await livePage(name);
  await kickOff(page);
  page.$("#lvInjury").click();
  page.$('[data-tab="match"]').click();
  const onMatch = () => page.tab() === "match" && page.w.history.state && page.w.history.state.tab === "match";
  for (let i = 0; i < 100 && !onMatch(); i++) await wait(10);   // two Back steps, each a few timer turns in jsdom
  check(name, page.tab() === "match" && page.$("#lvPick").hidden, "the Match tab didn't open or the picker stayed");
  check(name, page.w.history.state && page.w.history.state.tab === "match", `history is on ${page.w.history.state && page.w.history.state.tab}, expected Match`);
  return page;
});

// A finished match doesn't make the next "Make lineups" ask about a match in progress; Restore mid-match says so
await test("after full time", async () => {
  const name = "after full time";
  const page = await livePage(name);
  await kickOff(page);
  const r = stored(page.w).result;
  goTo(page, 10 * 60); page.$("#lvGo").click();                // paused mid-match
  page.$('[data-tab="squad"]').click();
  page.$("#restore").click();
  page.$("#tbText").value = backupCodeOf(stored(page.w)); page.$("#tbText").dispatchEvent(new page.w.Event("input", { bubbles: true }));
  page.$("#tbOk").click(); await wait(10);
  check(name, /match is in progress/.test(page.$("#askMsg").textContent), "Restore mid-match doesn't say a match is in progress");
  await answer(page, false); page.$("#tbCancel").click(); await wait(5);
  page.$('[data-tab="live"]').click();
  await kickOff(page);
  goTo(page, halfSecOf(r) + 1); await kickOff(page);
  goTo(page, r.matchLen * 60 + 5);
  page.$('[data-tab="match"]').click();
  await makeLineups(page);
  check(name, page.$("#askBack").hidden, `Make lineups after full time asked: "${page.$("#askMsg").textContent}"`);
  if (!page.$("#askBack").hidden) await answer(page, false);
  return page;
});

// Settings: "2 players" at once survives a reload; Sound alerts survives a change to another setting
await test("settings survive", async () => {
  const name = "settings survive";
  const page = openPage(); await wait(20);
  checkInit(name, page);
  set(page, "#setMaxSw", "2");
  set(page, "#setSound", "0");
  set(page, "#setHalf", "20");
  const s = stored(page.w);
  check(name, s.settings.sound === false, "changing the half length switched Sound alerts back on");
  check(name, s.settings.maxSw === 2, `maxSw saved as ${s.settings.maxSw}`);
  page.close();
  const again = openPage({ seed: s }); await wait(20);
  check(name, again.$("#setMaxSw").value === "2", `"2 players" came back as ${again.$("#setMaxSw").value} after a reload`);
  check(name, again.$("#setSound").value === "0", "Sound alerts came back On after a reload");
  return again;
});

// A player removed from the squad during the match: the Injury picker and the re-plan still work
await test("player removed mid-match", async () => {
  const name = "player removed mid-match";
  const page = await livePage(name);
  await kickOff(page);
  goTo(page, 7 * 60 + 20);
  const r = stored(page.w).result, cur = r.shifts.find(x => x.start * 60 <= elapsed(page) && elapsed(page) < x.end * 60);
  const gone = cur.on[0].id, hurt = cur.on[1].id;
  page.$('[data-tab="squad"]').click();
  page.$(`[data-del="${gone}"]`).click(); await answer(page, true);
  page.$('[data-tab="live"]').click(); await wait(10);
  await injure(page, hurt);
  const r1 = stored(page.w).result, B = r1.events[r1.events.length - 1].at;
  check(name, r1.shifts.find(x => x.start === B).on.some(o => o.id === gone), "the re-plan dropped a player who is on the pitch but no longer in the squad");
  await injure(page, gone);
  check(name, stored(page.w).result.players.find(p => p.id === gone).outAt !== undefined, "the removed player couldn't be marked as out");
  return page;
});

// Restore: names kept (empty → "Player", long → cut) and escaped; keepers must be in the squad; size limits; speed
await test("restore checks", async () => {
  const name = "restore checks";
  const page = openPage(); await wait(20);
  checkInit(name, page);
  page.$('[data-tab="squad"]').click();
  const paste = text => { page.$("#tbText").value = text; page.$("#tbText").dispatchEvent(new page.w.Event("input", { bubbles: true })); };
  const evil = '"><img src=x onerror=x()>';
  const squad = [
    { id: "a1", num: 1, name: "Вратар", pos: "GK", alt: [], pr: "normal" },
    { id: "a2", num: "", name: "", pos: "FWD", alt: [], pr: "normal" },
    { id: "a3", num: "1234", name: "Я".repeat(60), pos: "DEF", alt: ["MID"], pr: "more" },
    { id: "a4", num: 7, name: evil, pos: "MID", alt: [], pr: "less" },
    { id: "a5", num: 9, name: "No position", pos: "XX", alt: [], pr: "normal" }];
  const code = "ROTA1:" + b64url(JSON.stringify({ v: 1, squad, settings: {}, gk: "zz9", gk2: 'a4"x' }));
  page.$("#restore").click();
  paste(code);
  check(name, /^4 players \(1 left out: no position; 1 no name/.test(page.$("#tbNote").textContent), `the preview doesn't say what was left out: "${page.$("#tbNote").textContent}"`);
  page.$("#tbOk").click(); await answer(page, true);
  const s = stored(page.w), got = Object.fromEntries(s.squad.map(p => [p.id, p]));
  check(name, got.a2 && got.a2.name === "Player", "an empty name wasn't kept as Player");
  check(name, got.a3 && got.a3.name.length === 40 && got.a3.num === "1234", "a long name wasn't cut to 40, or the number 1234 was lost");
  check(name, s.gk === null || s.squad.some(p => p.id === s.gk), `the keeper id ${s.gk} isn't in the squad`);
  check(name, s.gk2 === null || s.squad.some(p => p.id === s.gk2), `the second keeper id ${s.gk2} isn't in the squad`);
  page.$('[data-tab="match"]').click(); page.$('[data-tab="squad"]').click();
  check(name, page.d.querySelectorAll("img").length === 0, "a name was written into the page as HTML");
  check(name, page.d.querySelector('.prow[data-id="a4"] .name').value === evil, "the name with < and \" didn't come back as typed");
  page.$("#restore").click();
  paste(code + " " + "x ".repeat(50001));
  check(name, /too long/.test(page.$("#tbNote").textContent), "a paste over 100,000 characters was accepted");
  const t = performance.now();
  paste(code + "\n" + "word ".repeat(8000));
  const ms = performance.now() - t;
  check(name, /^4 players/.test(page.$("#tbNote").textContent) && ms < 500, `a code followed by 8,000 words: ${Math.round(ms)} ms, "${page.$("#tbNote").textContent.slice(0, 40)}"`);
  page.$("#tbCancel").click();
  return page;
});

// Install hint: iPhone (Safari steps), Android Chrome (menu, or the Install button), dismiss, nothing on desktop
await test("install hint", async () => {
  const name = "install hint";
  const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  const AND = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  const ios = openPage({ ua: IOS }); await wait(20);
  check(name, !ios.$("#installHint").hidden && /Add to Home Screen/.test(ios.$("#installHint").textContent), "no iPhone install steps");
  ios.$("#installX").click();
  check(name, ios.$("#installHint").hidden && stored(ios.w).ui.installDismissed === true, "dismissing the hint didn't stick");
  reportErrors(name, ios); ios.close();
  const and = openPage({ ua: AND }); await wait(20);
  check(name, !and.$("#installHint").hidden && /Add to Home screen/.test(and.$("#installHint").textContent), "no Android menu hint");
  let prompted = false;
  const ev = new and.w.Event("beforeinstallprompt", { cancelable: true }); ev.prompt = () => { prompted = true; };
  and.w.dispatchEvent(ev);
  check(name, !!and.$("#installBtn"), "no Install button after beforeinstallprompt");
  if (and.$("#installBtn")) and.$("#installBtn").click();
  check(name, prompted, "Install didn't open the browser's install prompt");
  const desk = openPage(); await wait(20);
  check(name, desk.$("#installHint").hidden, "an install hint on a desktop browser");
  reportErrors(name, desk); desk.close();
  return and;
});

// The planner throwing: a message, and the button comes back
await test("planner error", async () => {
  const name = "planner error";
  const page = openPage(); await wait(20);
  present(page, ["p1", ...ORDER.slice(0, 9)]);
  page.w.requestAnimationFrame = () => { throw new Error("test"); };
  page.$("#generate").click(); await wait(20);
  check(name, /Couldn't make lineups/.test(page.$("#error").textContent), `no message when planning fails: "${page.$("#error").textContent}"`);
  check(name, !page.$("#generate").disabled, "Make lineups stays disabled after a failure");
  return page;
});

console.table(rows);
if (failures.length) {
  console.error(`\nFAILED (${failures.length}):\n- ` + failures.join("\n- "));
  process.exit(1);
}
console.log(`\nAll checks passed (${RUNS} runs per scenario).`);
process.exit(0);
