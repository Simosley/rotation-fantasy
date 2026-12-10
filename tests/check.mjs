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

// navigator.audioSession whose type keeps every value it was set to (.history): a give-back in between shows
function sessionWithHistory() {
  let type = "auto"; const s = { history: [] };
  Object.defineProperty(s, "type", { get: () => type, set: v => { type = v; s.history.push(v); }, enumerable: true });
  return s;
}
/* A page in jsdom. Everything the page script needs at load is stubbed in beforeParse, before it runs:
   matchMedia, scrolling, rAF, TextEncoder/Decoder, a fake clock (window.Date.now), a fake AudioContext that
   starts "suspended" like a real one, vibrate, clipboard, share, execCommand, navigator.audioSession,
   a switchable document.hidden, and on request a fake service worker, a fake screen wake lock,
   another user agent and history entries left by an earlier load (a reload keeps them).
   Audio fakes: the context's currentTime follows the fake clock while it is "running"; oscillators record
   {hz, type, start, stop, at} (page.osc), gains their ramps (page.gains), every node what it is connected to.
   A fake Audio element (page.audios; play() resolves, or rejects when page.audioPlay = "reject"),
   URL.createObjectURL keeping the blob (page.blobs) and revokeObjectURL recording the URL (page.revoked),
   navigator.mediaSession and MediaMetadata. audio:false = no AudioContext. sw:"waiting" = a worker waiting.
   navigator.audioSession.type keeps a history of the values set (page.audioSession.history). */
function openPage({ seed, audioPending = false, clipboard = true, share = false, execCommandResult = true, now,
  sw = false, wakeLock = null, ua = null, history = null, audio = true, audioPlay = "resolve" } = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push("jsdom: " + (e && e.message || e)));
  const page = { now: now ?? Date.now(), osc: [], vibrations: [], clipboardText: null, shared: [], audio: { pending: audioPending }, errors,
    hidden: false, intervals: [], contexts: [], swListeners: {}, locks: [], audioSession: sessionWithHistory(),
    gains: [], audios: [], blobs: [], revoked: [], audioPlay, mediaSession: { metadata: null, playbackState: "none" }, swPosted: [] };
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
      const node = (kind, extra) => { const n = { kind, to: null, disconnected: false, connect(x) { n.to = x; return x; }, disconnect() { n.disconnected = true; }, ...extra }; return n; };
      class FakeAudioContext {
        constructor() { this._state = "suspended"; this._t = 0; this._since = page.now; this._l = []; this.destination = { kind: "destination" }; page.contexts.push(this); }
        get state() { return this._state; }
        set state(v) {                                    // the clock only moves while "running"
          if (this._state === "running") this._t += (page.now - this._since) / 1000;
          this._since = page.now; const changed = v !== this._state; this._state = v;
          if (changed) this._l.slice().forEach(f => f({ type: "statechange", target: this }));
        }
        get currentTime() { return this._t + (this._state === "running" ? (page.now - this._since) / 1000 : 0); }
        addEventListener(t, f) { if (t === "statechange") this._l.push(f); }
        removeEventListener(t, f) { this._l = this._l.filter(x => x !== f); }
        resume() {
          if (page.audio.pending) return new Promise(() => {});           // stays pending (e.g. iPhone after the lock screen)
          return Promise.resolve().then(() => { if (this.state !== "closed") this.state = "running"; });
        }
        suspend() { this.state = "suspended"; return Promise.resolve(); }
        close() { this.state = "closed"; return Promise.resolve(); }
        createBuffer() { return {}; }
        createBufferSource() { return node("source", { buffer: null, start() {} }); }
        createGain() {
          const g = node("gain"), ev = [];
          g.events = ev;
          g.gain = { value: 1, setValueAtTime(v, t) { ev.push(["set", v, t]); }, exponentialRampToValueAtTime(v, t) { ev.push(["exp", v, t]); },
            linearRampToValueAtTime(v, t) { ev.push(["lin", v, t]); } };
          page.gains.push(g); return g;
        }
        createOscillator() {
          const ctx = this, o = node("osc", { type: "sine", frequency: { value: 440 } });
          o.start = t => { o.rec = { hz: o.frequency.value, type: o.type, start: t, stop: null, at: ctx.currentTime, node: o, ctx }; page.osc.push(o.rec); };
          o.stop = t => { if (o.rec) o.rec.stop = t; };
          return o;
        }
      }
      if (audio) w.AudioContext = FakeAudioContext;
      class FakeAudio {
        constructor(src) { this.src = src || ""; this.loop = false; this.paused = true; this.ended = false; this._ct = 0; this._since = page.now; this.error = null; this._l = {}; this.plays = 0; page.audios.push(this); }
        get currentTime() { return this._ct + (this.paused ? 0 : (page.now - this._since) / 1000); }
        set currentTime(v) { this._ct = v; this._since = page.now; }
        addEventListener(t, f) { (this._l[t] ||= []).push(f); }
        removeEventListener(t, f) { this._l[t] = (this._l[t] || []).filter(x => x !== f); }
        fire(t) { (this._l[t] || []).slice().forEach(f => f({ type: t, target: this })); }
        play() {
          this.plays++;
          if (page.audioPlay === "reject") return Promise.reject(new w.DOMException("not allowed", "NotAllowedError"));
          this._since = page.now; this.paused = false; Promise.resolve().then(() => this.fire("playing")); return Promise.resolve();
        }
        pause() { if (!this.paused) { this._ct = this.currentTime; this.paused = true; this.fire("pause"); } }
        removeAttribute(a) { if (a === "src") this.src = ""; }
        load() {}
      }
      w.Audio = FakeAudio;
      w.URL.createObjectURL = b => { page.blobs.push(b); return "blob:fake/" + page.blobs.length; };
      w.URL.revokeObjectURL = u => { page.revoked.push(u); };
      w.MediaMetadata = class { constructor(o) { Object.assign(this, o || {}); } };
      const def = (k, v) => Object.defineProperty(w.navigator, k, { value: v, configurable: true });
      def("vibrate", p => { page.vibrations.push(p); return true; });
      if (clipboard) def("clipboard", { writeText: t => { page.clipboardText = t; return Promise.resolve(); } });
      if (share) def("share", d => { page.shared.push(d); return Promise.resolve(); });
      def("audioSession", page.audioSession);
      def("mediaSession", page.mediaSession);
      if (ua) def("userAgent", ua);
      if (sw) {
        const worker = who => { const k = { state: who === "installing" ? "installing" : "installed", on: [], postMessage: m => page.swPosted.push([who, m]),
          addEventListener(t, fn) { if (t === "statechange") k.on.push(fn); } }; return k; };
        const reg = { waiting: sw === "waiting" ? worker("waiting") : null, installing: sw === "installing" ? worker("installing") : null,
          addEventListener() {}, update: () => Promise.resolve() };
        page.swReg = reg;
        def("serviceWorker", { controller: worker("controller"), register: () => Promise.resolve(reg), addEventListener: (t, f) => { page.swListeners[t] = f; } });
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
    // an oscillator still reaches the speaker: no node on its way to the destination is disconnected
    audible: rec => { let n = rec.node; while (n && n.kind !== "destination") { if (n.disconnected) return false; n = n.to; } return !!n; },
    // read a Blob made in the page (jsdom has no Blob.arrayBuffer)
    blobBytes: b => new Promise((ok, bad) => { const fr = new w.FileReader(); fr.onload = () => ok(new Uint8Array(fr.result)); fr.onerror = bad; fr.readAsArrayBuffer(b); }),
    tab: () => ["match", "squad", "live", "pay"].find(t => !w.document.querySelector("#tab-" + t).hidden),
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
  check(name, s2.ui && isDeepStrictEqual(s2.ui.lockTest, {}), `ui.lockTest did not default to {}: ${JSON.stringify(s2.ui && s2.ui.lockTest)}`);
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

// The match alerts' sound, pinned (spec 02, written before beep() was refactored): times, pitches, gains, wiring
const PINNED = {            // [offset s, length s, Hz, gain], square waves, starting 0.02 s after the call
  change: [[0, 0.18, 2600, 0.6], [0.28, 0.18, 2600, 0.6], [0.56, 0.18, 2600, 0.6]],
  warn: [[0, 0.12, 2000, 0.35]],
  half: [[0, 0.6, 2000, 0.6], [0.8, 0.6, 2000, 0.6]],
};
const near = (a, b, eps = 1e-6) => typeof a === "number" && Math.abs(a - b) <= eps;
// the oscillators one pattern made; t0 = when the pattern starts (default: 0.02 s after the call)
function checkPattern(name, page, kind, recs, t0) {
  const pin = PINNED[kind];
  if (recs.length !== pin.length) { fail(name, `${kind}: ${recs.length} oscillators, expected ${pin.length}`); return; }
  if (t0 === undefined) t0 = recs[0].at + 0.02;
  pin.forEach(([o, len, hz, g], i) => {
    const r = recs[i], gain = r.node.to;
    check(name, r.type === "square" && r.hz === hz, `${kind} tone ${i}: ${r.type} ${r.hz} Hz, expected square ${hz} Hz`);
    check(name, near(r.start, t0 + o) && near(r.stop, t0 + o + len + 0.05), `${kind} tone ${i}: start ${r.start}, stop ${r.stop}, expected ${t0 + o}, ${t0 + o + len + 0.05}`);
    const ev = gain && gain.events || [], want = [["set", 0.0001, t0 + o], ["exp", g, t0 + o + 0.01], ["exp", 0.0001, t0 + o + len]];
    check(name, ev.length === 3 && want.every((w, k) => ev[k][0] === w[0] && near(ev[k][1], w[1]) && near(ev[k][2], w[2])),
      `${kind} tone ${i}: gain ramps ${JSON.stringify(ev)}, expected ${JSON.stringify(want)}`);
  });
}
await test("beep patterns (pinned)", async () => {
  const name = "beep patterns (pinned)";
  const page = await livePage(name);
  page.advance(1234);
  page.$("#testSound").click(); await flush(); await flush();
  const ctx = page.contexts[0];
  const ch = page.osc.slice();
  checkPattern(name, page, "change", ch);
  check(name, ch.every(r => r.node.to && r.node.to.kind === "gain" && r.node.to.to === ctx.destination), "Test sound's tones aren't wired oscillator → gain → speaker");
  await kickOff(page);
  const r = stored(page.w).result, first = r.shifts[changeStarts(r)[0]].start, hs = halfSecOf(r);
  page.advance(3000); page.tick();                              // the context clock has moved on
  let n = page.osc.length;
  goTo(page, first * 60 - 30);
  checkPattern(name, page, "warn", page.osc.slice(n));
  check(name, page.osc.length > n && near(page.osc[n].at, ctx.currentTime, 1e-3) && page.osc[n].at > 1, "the warning isn't scheduled from the context's current time");
  goTo(page, first * 60 + 1);
  page.$("#lvDone").click();
  n = page.osc.length;
  goTo(page, hs + 1);
  checkPattern(name, page, "half", page.osc.slice(n));
  check(name, page.osc.slice(n).every(r => page.audible(r)), "the half-time beeps aren't connected to the speaker");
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

/* ---------- 6. Spec 02: the Reload tap, and the locked-screen sound test ---------- */
// Reload on the update banner: "dropChecks" to the old worker first, then "skipWaiting"; "Updating…"; a second tap does nothing
await test("update: Reload tap", async () => {
  const name = "update: Reload tap";
  const page = openPage({ sw: "waiting" }); await wait(20);
  checkInit(name, page);
  page.tick();
  const btn = page.$("#banner button");
  check(name, !page.$("#banner").hidden && /New version ready/.test(page.$("#banner").textContent), `no update banner with a worker waiting: "${page.$("#banner").textContent}"`);
  if (btn) btn.click();
  await flush();
  check(name, JSON.stringify(page.swPosted) === JSON.stringify([["controller", "dropChecks"], ["waiting", "skipWaiting"]]),
    `messages after the tap: ${JSON.stringify(page.swPosted)}, expected dropChecks to the controller, then skipWaiting to the waiting worker`);
  check(name, /Updating…/.test(page.$("#banner").textContent) && hasClass(page.$("#banner"), "update"), `the banner doesn't say Updating…: "${page.$("#banner").textContent}"`);
  page.tick();
  if (page.$("#banner button")) page.$("#banner button").click();
  await flush();
  check(name, page.swPosted.length === 2, `a second tap sent more messages: ${JSON.stringify(page.swPosted)}`);
  check(name, /UPDATE_FALLBACK_MS = 12000/.test(HTML) && /setTimeout\(reloadNow, UPDATE_FALLBACK_MS\)/.test(HTML), "the fallback reload doesn't wait UPDATE_FALLBACK_MS (12 s)");
  reportErrors(name, page); page.close();
  // a worker already installing when register() resolved gets its banner too
  const inst = openPage({ sw: "installing" }); await wait(20);
  const w = inst.swReg.installing;
  check(name, w && w.on.length === 1, "no statechange listener on a worker that was installing when register() resolved");
  if (w) { w.state = "installed"; w.on.forEach(fn => fn()); }
  inst.tick();
  check(name, /New version ready/.test(inst.$("#banner").textContent), "no update banner after the installing worker installed");
  return inst;
});

// Reload tap, then Kick off before the new worker takes over: no reload into the match, and the 12-s fallback is
// cancelled, so after Reset clock nothing reloads by itself (review 02-04 G4). jsdom reports any reload as an error.
await test("update: no reload into a match", async () => {
  const name = "update: no reload into a match";
  const page = await livePage(name, { sw: "waiting" }); await wait(10);
  const fallbacks = [], realST = page.w.setTimeout, realCT = page.w.clearTimeout;   // hold the page's 12-s fallback timer
  page.w.setTimeout = (fn, ms, ...a) => { if (ms === 12000) { const f = { fn, cleared: false }; fallbacks.push(f); return f; } return realST.call(page.w, fn, ms, ...a); };
  page.w.clearTimeout = id => { const f = fallbacks.find(x => x === id); if (f) f.cleared = true; else realCT.call(page.w, id); };
  page.tick();
  check(name, /New version ready/.test(page.$("#banner").textContent), `no update banner before the match: "${page.$("#banner").textContent}"`);
  if (page.$("#banner button")) page.$("#banner button").click();
  await flush(); await flush();
  check(name, fallbacks.length === 1, `the Reload tap set ${fallbacks.length} 12-s fallback timers, expected 1`);
  await kickOff(page);
  check(name, stored(page.w).live && stored(page.w).live.running, "Kick off didn't start the clock");
  page.swListeners.controllerchange && page.swListeners.controllerchange();       // the new worker takes over during the match
  await flush();
  const reloaded = () => page.errors.some(e => /navigation/i.test(e));
  check(name, !reloaded(), "the page reloaded into the match");
  check(name, !/New version|Updating/.test(page.$("#banner").textContent), `update banner during the match: "${page.$("#banner").textContent}"`);
  check(name, fallbacks.every(f => f.cleared), "the 12-s fallback timer is still set after the reload was skipped");
  page.$("#lvReset").click(); await answer(page, true);
  page.tick();
  check(name, /New version ready/.test(page.$("#banner").textContent), `no update banner after Reset clock: "${page.$("#banner").textContent}"`);
  fallbacks.filter(f => !f.cleared).forEach(f => f.fn());                          // 12 s after the tap
  await flush();
  check(name, !reloaded(), "the page reloaded by itself after Reset clock (the fallback timer wasn't cancelled)");
  page.errors.splice(0, page.errors.length, ...page.errors.filter(e => !/navigation/i.test(e)));   // reported above by name
  return page;
});

// the locked-screen test: what a page needs
const LT_A1 = [[0.3, "warn"], [20, "change"], [40, "change"], [41.2, "change"], [60, "change"], [61.2, "change"], [62.4, "change"]];
const LT_A6 = [[0.3, "warn"], [60, "change"], [180, "change"], [181.2, "change"], [330, "change"], [331.2, "change"], [332.4, "change"]];
const ltRec = (page, m) => ((stored(page.w) || {}).ui || {}).lockTest && stored(page.w).ui.lockTest[m];
const ltText = page => page.$("#ltLines").textContent;
const runSteps = (page, ms, every = 500) => { for (let t = 0; t < ms; t += every) { page.advance(Math.min(every, ms - t)); page.step(); } };
async function ltPage(name, opts) { const page = openPage(opts); await wait(20); checkInit(name, page); page.$("#settingsPanel").open = true; page.$("#lockTest").open = true; return page; }
async function startA(page) { page.$("#ltA").click(); await flush(); await flush(); }
// the oscillators of one run, grouped into patterns, checked against the schedule (offsets from the context time at the start)
function checkSchedule(name, page, recs, sched) {
  const ctx0 = recs.length ? recs[0].start - 0.3 : 0;
  let i = 0;
  for (const [off, kind] of sched) {
    const n = PINNED[kind].length, part = recs.slice(i, i + n); i += n;
    if (part.length < n || !near(part[0].start, ctx0 + off, 0.05)) { fail(name, `no ${kind} pattern at +${off} s (got ${part[0] ? (part[0].start - ctx0).toFixed(2) : "nothing"})`); return ctx0; }
    checkPattern(name, page, kind, part, ctx0 + off);
  }
  check(name, recs.length === i, `${recs.length} oscillators scheduled, expected ${i}`);
  return ctx0;
}

await test("lock test: block", async () => {
  const name = "lock test: block";
  const page = openPage(); await wait(20);
  checkInit(name, page);
  const box = page.$("#lockTest");
  check(name, box && box.tagName === "DETAILS" && box.closest("#settingsPanel") && !box.open, "the locked-screen test isn't a closed <details> in Match settings");
  check(name, box && /Sound with the screen locked \(test\)/.test(box.querySelector("summary").textContent), "the summary text is wrong");
  check(name, ["#ltA", "#ltB", "#ltC"].every(s => !page.$(s).hidden) && !box.hidden, "a test button is hidden on a phone that can play all three");
  check(name, page.$("#ltLen").value === "1" && /6 minutes/.test(page.$("#ltLen").textContent), "Length isn't 1 minute / 6 minutes");
  reportErrors(name, page); page.close();
  const noWA = openPage({ audio: false }); await wait(20);
  check(name, noWA.$("#ltA").hidden && noWA.$("#ltC").hidden && !noWA.$("#ltB").hidden && !noWA.$("#lockTest").hidden, "without Web Audio: A and C should be hidden, B shown");
  return noWA;
});

await test("lock test A", async () => {
  const name = "lock test A";
  const page = await ltPage(name);
  page.advance(5000);
  await startA(page);
  const rec = ltRec(page, "A");
  check(name, rec && rec.running === true && rec.len === 1 && rec.app === (HTML.match(/APP_VERSION = "([^"]+)"/) || [])[1], `no running record saved at the start: ${JSON.stringify(rec)}`);
  check(name, page.audioSession.type === "playback", "the test doesn't take the \"playback\" audio session");
  check(name, !page.$("#ltRun").hidden && page.$("#ltRunText").textContent === "Test A running (65 seconds)… lock the phone now." && page.$("#ltBtns").hidden,
    `running state not shown: "${page.$("#ltRunText").textContent}"`);
  check(name, page.mediaSession.metadata && /sound test/.test(page.mediaSession.metadata.title), "no Media Session title");
  const recs = page.osc.slice(), ctx = page.contexts[0];
  checkSchedule(name, page, recs, LT_A1);
  const bus = recs[0] && recs[0].node.to && recs[0].node.to.to;
  check(name, bus && bus.kind === "gain" && bus.to === ctx.destination && recs.every(r => r.node.to.to === bus), "the tones don't all go through one bus gain to the speaker");
  runSteps(page, 64000);
  check(name, page.audioSession.type === "playback" && ltRec(page, "A").running, "the test ended before 65 s");
  runSteps(page, 1500);
  check(name, page.audioSession.type === "auto", `the session isn't given back after the test (${page.audioSession.type})`);
  check(name, !ltRec(page, "A").running && page.$("#ltRun").hidden && !page.$("#ltBtns").hidden, "the test didn't end at 65 s");
  check(name, page.mediaSession.metadata === null && page.mediaSession.playbackState === "none", "the Media Session wasn't cleared");
  check(name, /Test A · \d\d:\d\d · 1 min · browser · other: screen not turned off · longest timer gap 1 s · audio clock ran 65 of 65 s\./.test(ltText(page)), `result line: "${ltText(page)}"`);
  check(name, page.$("#ltNextStep").textContent === "Now run B, then C.", `next step: "${page.$("#ltNextStep").textContent}"`);
  page.$("#ltCopy").click(); await flush();
  const copied = (page.clipboardText || "").split("\n");
  check(name, copied[0].startsWith("Test A ·") && /^Rotation board 2026\.12\./.test(copied[1] || "") && copied[2] === page.w.navigator.userAgent
    && /^Heard: A … · B … · C … · iOS\/Android version …$/.test(copied[3] || "") && copied.length === 4,
    `Copy results: the lines, the version, the browser's description, then "Heard: …" to fill in: "${page.clipboardText}"`);
  // Stop: the bus is cut, the session given back
  const n = page.osc.length;
  await startA(page);
  runSteps(page, 5000);
  page.$("#ltStop").click();
  const after = page.osc.slice(n);
  check(name, after.length === 19 && after.every(r => !page.audible(r)), "Stop didn't disconnect the bus");
  check(name, page.audioSession.type === "auto" && /stopped at 5 s/.test(ltText(page)), `Stop: session ${page.audioSession.type}, line "${ltText(page)}"`);
  // 6 minutes: rounds at 60, 180, 330
  set(page, "#ltLen", "6");
  const m = page.osc.length;
  await startA(page);
  checkSchedule(name, page, page.osc.slice(m), LT_A6);
  check(name, /running \(5 minutes 35\)/.test(page.$("#ltRunText").textContent), `6-minute end: "${page.$("#ltRunText").textContent}"`);
  page.$("#ltStop").click();
  return page;
});

await test("lock test A: late clock", async () => {
  const name = "lock test A: late clock";
  const page = await ltPage(name, { ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" });
  await startA(page);
  const recs = page.osc.slice(), ctx = page.contexts[0];
  runSteps(page, 5000);
  page.hidden = true; page.step();
  ctx.state = "suspended";                                      // the phone froze Web Audio at the lock
  page.advance(30000);
  ctx.state = "running";                                        // ...and runs it again on return
  page.hidden = false; page.tick();
  check(name, recs.length > 0 && recs.every(r => !page.audible(r)), "late beeps weren't cut on return (the bus is still connected)");
  const rec = ltRec(page, "A");
  check(name, rec && Math.abs(rec.lateStopped - 30) <= 1 && !rec.running, `lateStopped ${rec && rec.lateStopped}, expected about 30`);
  check(name, /iOS 18\.5: screen off 5–35 s · .*audio clock stopped for 30 s/.test(ltText(page)), `result line: "${ltText(page)}"`);
  check(name, (rec.events || []).some(e => e[1] === "audio suspended"), `the context's statechange wasn't logged: ${JSON.stringify(rec.events)}`);
  check(name, page.audioSession.type === "auto", "the session wasn't given back after the late stop");
  return page;
});

await test("lock test: screen off", async () => {
  const name = "lock test: screen off";
  const page = await ltPage(name);
  await startA(page);
  runSteps(page, 3000);
  page.hidden = true; page.step();
  page.advance(55000);
  page.hidden = false; page.tick();
  runSteps(page, 7500);
  const rec = ltRec(page, "A");
  check(name, rec && isDeepStrictEqual(rec.screenOff, [3, 58]), `screenOff ${JSON.stringify(rec && rec.screenOff)}, expected [3, 58]`);
  check(name, /screen off 3–58 s · longest timer gap 55 s/.test(ltText(page)), `result line: "${ltText(page)}"`);
  // the end comes while hidden: the sound stops then, the record stays open until the page is shown
  await startA(page);
  runSteps(page, 4000);
  page.hidden = true; page.step();
  runSteps(page, 63000);
  check(name, page.audioSession.type === "auto" && !ltRec(page, "A").running, "the end while hidden didn't stop the test");
  page.advance(10000);
  page.hidden = false; page.tick();
  check(name, isDeepStrictEqual(ltRec(page, "A").screenOff, [4, 77]), `end while hidden: screenOff ${JSON.stringify(ltRec(page, "A").screenOff)}, expected [4, 77]`);
  return page;
});

await test("lock test B", async () => {
  const name = "lock test B";
  const page = await ltPage(name);
  page.$("#ltB").click();
  const a = page.audios[0];
  check(name, a && a.plays === 1, "play() wasn't called inside the tap");
  const blob = page.blobs[0];
  check(name, blob && blob.type === "audio/wav", `blob type ${blob && blob.type}`);
  if (blob) {
    const b = await page.blobBytes(blob), v = new DataView(b.buffer), str = (o, n) => String.fromCharCode(...b.slice(o, o + n));
    check(name, str(0, 4) === "RIFF" && str(8, 4) === "WAVE" && str(12, 4) === "fmt " && str(36, 4) === "data", "not a RIFF/WAVE file with fmt and data");
    check(name, v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 && v.getUint32(24, true) === 8000 && v.getUint16(32, true) === 2 && v.getUint16(34, true) === 16,
      `format: PCM ${v.getUint16(20, true)}, ${v.getUint16(22, true)} ch, ${v.getUint32(24, true)} Hz, align ${v.getUint16(32, true)}, ${v.getUint16(34, true)} bit`);
    check(name, v.getUint32(40, true) === 1040000 && b.length === 44 + 1040000 && v.getUint32(4, true) === 36 + 1040000, `data size ${v.getUint32(40, true)}, expected 1,040,000`);
    const peak = (t0, t1) => { let m = 0; for (let k = Math.round(t0 * 8000); k < Math.round(t1 * 8000); k++) m = Math.max(m, Math.abs(v.getInt16(44 + k * 2, true))); return m; };
    check(name, peak(0.30, 0.40) > 5000 && peak(20.00, 20.15) > 5000, `no tone at 0.3 s (${peak(0.30, 0.40)}) or 20 s (${peak(20.00, 20.15)})`);
    check(name, peak(9.9, 10.1) === 0, `not silent at 10 s (${peak(9.9, 10.1)})`);
    // every triple of rounds 2 and 3 is in the track (the rounds must be told apart), silence between them
    const triples = [40, 41.2, 60, 61.2, 62.4];
    check(name, triples.every(t => peak(t, t + 0.15) > 5000), `rounds 2 and 3 aren't all in the track: ${triples.map(t => `${t} s ${peak(t, t + 0.15)}`).join(", ")}`);
    check(name, peak(42.5, 59.9) === 0, `not silent between rounds 2 and 3 (${peak(42.5, 59.9)})`);
    // pitch: sign changes per second / 2 (start beep 2000 Hz, rounds 2600 Hz, as PATTERNS)
    const hz = (t0, t1) => { let n = 0, prev = 0; for (let k = Math.round(t0 * 8000); k < Math.round(t1 * 8000); k++) { const x = v.getInt16(44 + k * 2, true); if (x) { if (prev && (x > 0) !== (prev > 0)) n++; prev = x; } } return n / 2 / (t1 - t0); };
    check(name, Math.abs(hz(20.02, 20.16) - 2600) < 60 && Math.abs(hz(0.31, 0.41) - 2000) < 60, `pitch: round ${Math.round(hz(20.02, 20.16))} Hz (2600), start beep ${Math.round(hz(0.31, 0.41))} Hz (2000)`);
  }
  await flush(); await flush();
  check(name, ltRec(page, "B") && ltRec(page, "B").running && page.audioSession.type === "playback", "Test B didn't start");
  runSteps(page, 66000);
  check(name, !ltRec(page, "B").running && page.revoked.includes("blob:fake/1") && a.paused, "the track wasn't stopped and its URL revoked at the end");
  check(name, page.audioSession.type === "auto", "the session isn't given back after Test B");
  check(name, /Test B · .*track at 65 s, playing/.test(ltText(page)), `result line: "${ltText(page)}"`);
  // the phone paused the track while locked: cut on return, not played late
  page.$("#ltB").click(); await flush(); await flush();
  const a2 = page.audios[1];
  runSteps(page, 10000);
  page.hidden = true; page.step();
  a2.pause();
  page.advance(20000);
  page.hidden = false; page.tick();
  check(name, !ltRec(page, "B").running && ltRec(page, "B").lateStopped >= 19, `paused track: lateStopped ${ltRec(page, "B").lateStopped}`);
  check(name, /track stopped for 2\d s, the rest cut · events: pause 10 s/.test(ltText(page)), `result line: "${ltText(page)}"`);
  reportErrors(name, page); page.close();
  // play() refused: no test, a toast, the session given back
  const no = await ltPage(name, { audioPlay: "reject" });
  no.$("#ltB").click(); await flush(); await flush();
  check(name, /Sound is blocked\. Tap the test again\./.test(no.$("#toast").textContent), `no toast when play() is refused: "${no.$("#toast").textContent}"`);
  check(name, !ltRec(no, "B") && no.$("#ltRun").hidden && no.audioSession.type === "auto" && no.revoked.length === 1, "play() refused: a test still started, or the session/URL wasn't given back");
  return no;
});

await test("lock test C", async () => {
  const name = "lock test C";
  const page = await ltPage(name);
  page.$("#ltC").click();
  const a = page.audios[0];
  check(name, a && a.plays === 1 && a.loop === true, "the silent track isn't played (looping) inside the tap");
  if (page.blobs[0]) {
    const b = await page.blobBytes(page.blobs[0]), v = new DataView(b.buffer);
    let silent = true; for (let k = 44; k < b.length; k += 2) if (v.getInt16(k, true) !== 0) { silent = false; break; }
    check(name, v.getUint32(40, true) === 80000 && silent, `not a silent 5-s track: ${v.getUint32(40, true)} bytes`);
  }
  await flush(); await flush();
  check(name, page.osc.length === 0, "C scheduled beeps ahead");
  runSteps(page, 1000);
  check(name, page.beeps(2000) === 1, `no start beep at 0.3 s (${page.beeps(2000)})`);
  runSteps(page, 19000);
  check(name, page.beeps(2600) === 3, `expected one change pattern at 20 s, got ${page.beeps(2600)} tones`);
  page.advance(30000); page.step();                               // a 30-s jump past round 2 (40 s, 41.2 s)
  check(name, page.beeps(2600) === 3, `round 2 played late (${page.beeps(2600)} tones)`);
  check(name, isDeepStrictEqual(ltRec(page, "C").skipped, [[2, 10]]), `skipped: ${JSON.stringify(ltRec(page, "C").skipped)}`);
  runSteps(page, 16000);
  check(name, page.beeps(2600) === 12, `expected round 3 (9 tones) on time, got ${page.beeps(2600) - 3}`);
  check(name, page.osc.every(r => r.at <= r.start), "a tone was scheduled in the past");
  check(name, !ltRec(page, "C").running && page.audioSession.type === "auto" && a.paused, "Test C didn't end cleanly at 65 s");
  check(name, /Test C · .*round 2 skipped, 10 s late/.test(ltText(page)), `result line: "${ltText(page)}"`);
  // the first triple of round 2 played, the second is late: "part of round 2"
  page.$("#ltC").click(); await flush(); await flush();
  runSteps(page, 41000);
  page.advance(3000); page.step();                                // 41.2 s is 2.8 s late at 44 s
  check(name, isDeepStrictEqual(ltRec(page, "C").skipped, [[2, 3, "part"]]), `part of a round: skipped ${JSON.stringify(ltRec(page, "C").skipped)}`);
  page.$("#ltStop").click();
  check(name, /part of round 2 skipped, 3 s late/.test(ltText(page)), `part of a round: "${ltText(page)}"`);
  return page;
});

await test("lock test: guards", async () => {
  const name = "lock test: guards";
  const page = await ltPage(name);
  present(page, ["p1", ...ORDER.slice(0, 9)]);
  await startA(page);
  const recs = page.osc.slice();
  const connected = () => recs.length > 0 && recs.every(r => page.audible(r));
  check(name, page.$("#testSound").disabled && page.$("#lvTestSound").disabled, "Test sound isn't disabled during a test");
  page.$("#testSound").disabled = false; page.$("#testSound").click();      // if it were tapped anyway
  await wait(2700);                                                         // Test sound gives the audio back after 2.5 s
  check(name, page.audioSession.type === "playback" && connected(), "Test sound gave the session back during a test");
  set(page, "#setSound", "0");
  check(name, page.audioSession.type === "playback" && connected(), "Sound alerts Off gave the session back during a test");
  await makeLineups(page);
  check(name, page.audioSession.type === "playback" && connected() && ltRec(page, "A").running, "Make lineups gave the session back or ended the test");
  page.$('[data-tab="live"]').click();
  page.$("#lvPlus").click();                                                // +1': a match
  check(name, !ltRec(page, "A").running && ltRec(page, "A").end === "match" && !connected(), "+1' didn't end the test");
  check(name, page.audioSession.type === "auto", "sound Off, the match: the session wasn't given back");
  check(name, page.$("#ltA").disabled && page.$("#ltB").disabled && page.$("#ltC").disabled && !page.$("#ltNote").hidden, "the test buttons aren't disabled during a match");
  page.$("#ltA").disabled = false; page.$("#ltA").click(); await flush(); await flush();
  check(name, ltRec(page, "A").end === "match", "a test started during a match");
  reportErrors(name, page); page.close();
  // Kick off ends a test without giving the audio back (sound on)
  const k = await ltPage(name);
  present(k, ["p1", ...ORDER.slice(0, 9)]);
  await makeLineups(k);
  await startA(k);
  const kr = k.osc.slice(), h0 = k.audioSession.history.length;
  k.$('[data-tab="live"]').click();
  await kickOff(k);
  const between = k.audioSession.history.slice(h0);
  check(name, !between.includes("auto"), `Kick off gave the session back in between (an iPhone would suspend and resume the audio in one tap): ${between.join(" → ")}`);
  check(name, !ltRec(k, "A").running && /ended by Kick off/.test(ltText(k)), `Kick off didn't end the test: "${ltText(k)}"`);
  check(name, kr.every(r => !k.audible(r)) && k.audioSession.type === "playback", "Kick off: the test's sound wasn't cut, or the match lost the session");
  check(name, !k.$("#testSound").disabled && !k.$("#lvTestSound").disabled, "Test sound stays disabled after the test");
  reportErrors(name, k); k.close();
  // Test A's sound unlock still pending (up to 800 ms): a give-back from elsewhere (Test sound's 2.5-s timer, here
  // Sound alerts Off, both call audioMatchMode(false)) is ignored
  const s = await ltPage(name, { audioPending: true });
  s.$("#ltA").click(); await flush();
  check(name, s.audioSession.type === "playback", "Test A didn't take the session at the tap");
  set(s, "#setSound", "0");
  check(name, s.audioSession.type === "playback", "a give-back while Test A was starting took the session away (review 02-04 G8)");
  await wait(900);                                                          // the pending unlock gives up: "Sound is blocked"
  return s;
});

// What is saved while a test runs: the 5-s heartbeat ("closed … about N s into the test"), and each track event at
// once (a page dropped while locked keeps the pause that explains it)
await test("lock test: saved while it runs", async () => {
  const name = "lock test: saved while it runs";
  const page = await ltPage(name);
  await startA(page);
  runSteps(page, 12000);
  const r = ltRec(page, "A");
  check(name, r && r.running === true && r.beat === 10, `heartbeat: ${JSON.stringify(r && { running: r.running, beat: r.beat })}, expected running with beat 10`);
  page.$("#ltStop").click();
  page.$("#ltB").click(); await flush(); await flush();
  runSteps(page, 7000);
  page.audios[0].pause();                                                   // no step after it
  const ev = (ltRec(page, "B") || {}).events || [];
  check(name, ev.some(e => e[1] === "pause" && e[0] === 7), `the track's pause isn't saved before the next step: ${JSON.stringify(ev)}`);
  page.$("#ltStop").click();
  return page;
});

// Late sound while the page is hidden. A: the audio clock stops and the step keeps running (a call, another app's
// sound): cut within 2 s (review 02-04 G2). B: a paused track is cut when the page is shown again, and when the
// step wakes after a gap while still hidden. A: the end found late never shows more seconds than the test has (G7).
await test("lock test: late sound while hidden", async () => {
  const name = "lock test: late sound while hidden";
  const page = await ltPage(name);
  const stopLeft = () => { if (!page.$("#ltRun").hidden) page.$("#ltStop").click(); };   // a test not cut in a step before (reported there)
  await startA(page);
  const recs = page.osc.slice(), ctx = page.contexts[0];
  runSteps(page, 5000);
  page.hidden = true; page.step();
  ctx.state = "suspended";
  runSteps(page, 2000);
  let r = ltRec(page, "A");
  check(name, r && !r.running && r.end === "late" && r.lateStopped <= 2 && recs.every(x => !page.audible(x)),
    `A, clock stopped while hidden with the step running: not cut within 2 s (${JSON.stringify(r && { running: r.running, end: r.end, lateStopped: r.lateStopped })})`);
  ctx.state = "running";
  page.hidden = false; page.tick();
  check(name, /audio clock stopped for [12] s, the rest cut/.test(ltText(page)), `A: result line "${ltText(page)}"`);
  // A, the step frozen from 3 s to 105 s: "ran 65 of 65 s"
  stopLeft();
  await startA(page);
  runSteps(page, 3000);
  page.hidden = true; page.step();
  page.advance(102000); page.step();
  page.hidden = false; page.tick();
  check(name, /audio clock ran 65 of 65 s/.test(ltText(page)) && !ltRec(page, "A").running, `A, end found late: "${ltText(page)}"`);
  // B, paused at the lock, the step keeps running (gaps of 0.5 s): cut when shown
  stopLeft();
  page.$("#ltB").click(); await flush(); await flush();
  runSteps(page, 5000);
  page.hidden = true; page.step();
  page.audios[0].pause();
  runSteps(page, 5000);
  page.hidden = false; page.tick();
  r = ltRec(page, "B");
  check(name, r && !r.running && r.lateStopped >= 4 && page.audios[0].paused, `B, paused track, shown again: not cut (${JSON.stringify(r && { running: r.running, lateStopped: r.lateStopped })})`);
  // B, paused at the lock, the step frozen for 30 s, then one step while still hidden: cut then
  stopLeft();
  page.$("#ltB").click(); await flush(); await flush();
  runSteps(page, 5000);
  page.hidden = true; page.step();
  page.audios[1].pause();
  page.advance(30000); page.step();
  r = ltRec(page, "B");
  check(name, r && !r.running && Math.abs(r.lateStopped - 30) <= 1, `B, a step after a 30-s gap while hidden: not cut (${JSON.stringify(r && { running: r.running, lateStopped: r.lateStopped })})`);
  page.hidden = false; page.tick();
  return page;
});

// The phone in the line: Safari on iOS 26+ and Chrome on Android report fixed OS versions (iOS 18.6, Android 10);
// the line shows the browser's version instead, the copied text carries the browser's own description (review 02-04 G1)
await test("lock test: the phone in the line", async () => {
  const name = "lock test: the phone in the line";
  const SAFARI_26 = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
  const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
  let page = null;
  for (const [ua, head, os] of [[SAFARI_26, "Safari 26.1 · iOS", "iOS"], [CHROME_ANDROID, "Chrome 143 · Android", "Android"]]) {
    if (page) { reportErrors(name, page); page.close(); }
    page = await ltPage(name, { ua });
    await startA(page);
    const ctx = page.contexts[0];
    ctx._l.slice().forEach(f => f({ type: "statechange", target: ctx }));      // real Chrome: "running" arrives just after the start
    runSteps(page, 3000);
    page.$("#ltStop").click();
    const r = ltRec(page, "A");
    check(name, r && r.os === os && ltText(page).includes(` · 1 min · ${head}: screen not turned off`), `${head}: record os "${r && r.os}", line "${ltText(page)}"`);
    check(name, !/18\.6|Android 10/.test(ltText(page)), `the line shows a fixed OS version: "${ltText(page)}"`);
    check(name, !/events:/.test(ltText(page)), `"audio running 0 s" shown: "${ltText(page)}"`);
    page.$("#ltCopy").click(); await flush();
    check(name, (page.clipboardText || "").split("\n").includes(ua), `the copied text lacks the browser's description: "${page.clipboardText}"`);
  }
  reportErrors(name, page); page.close();
  // after all three: ask for the rounds and the OS version
  const s = await savedState();
  const rec = { at: Date.now() - 60000, len: 1, running: false, beat: 65, screenOff: null, maxGap: 1, lateStopped: 0, events: [], os: "iOS", browser: "Safari 26.1", app: "2026.12.2", standalone: false, audioSession: true };
  s.ui.lockTest = { A: { ...rec, clockRan: 65, wall: 65 }, B: { ...rec, trackAt: 65, track: "ended" }, C: { ...rec, trackAt: 3, track: "playing", skipped: [] } };
  const all = openPage({ seed: s }); await wait(20);
  check(name, /fill in the last line .*iOS or Android version.*Settings → General → About/.test(all.$("#ltNextStep").textContent), `next step after all three: "${all.$("#ltNextStep").textContent}"`);
  return all;
});

await test("lock test: closed during the test", async () => {
  const name = "lock test: closed during the test";
  const s = await savedState();
  const at = Date.now() - 60000;
  s.ui.lockTest = { A: { at, len: 1, running: true, beat: 25, screenOff: [3, null], maxGap: 0, lateStopped: 0, events: [], clockRan: 0, os: "iOS 18.5", app: "2026.12.2", standalone: true, audioSession: true } };
  const page = openPage({ seed: s }); await wait(20);
  checkInit(name, page);
  check(name, /Test A · \d\d:\d\d · 1 min · home-screen app · iOS 18\.5: the page was closed or reloaded about 25 s into the test\./.test(ltText(page)), `line: "${ltText(page)}"`);
  check(name, ltRec(page, "A") && ltRec(page, "A").closed === true && ltRec(page, "A").running === false, "the record wasn't closed at load");
  return page;
});

/* ---------- 7. Spec 03: the Pay tab ---------- */
// Local times in Sofia, so a date taken from toISOString() (UTC) is caught on any machine
const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "Europe/Sofia";
const WED = new Date(2026, 11, 9, 12).getTime();               // Wednesday 9 December 2026, 12:00 local
const THU = new Date(2026, 11, 10, 9).getTime();
const SQUAD_ORDER = ["p1", "p23", "p4", "p5", "p13", "p17", "p3", "p7", "p10", "p8", "p18", "p69", "p72"];
const TWELVE = SQUAD_ORDER.filter(id => id !== "p72");          // both keepers included
async function payPage(name, opts = {}) { const page = openPage({ now: WED, ...opts }); await wait(20); checkInit(name, page); return page; }
const toTab = (page, t) => page.$(`[data-tab="${t}"]`).click();
const att = (page, id) => { toTab(page, "match"); page.$(`[data-att="${id}"]`).click(); toTab(page, "pay"); };   // tick / untick on Match, back to Pay
const prow = (page, id) => page.$(`#payRows [data-pay="${id}"]`);
const rowIds = page => [...page.d.querySelectorAll("#payRows [data-pay]")].map(b => b.dataset.pay);
const pv = page => page.w.rotaPay.payView();
const paySt = page => (stored(page.w) || {}).pay;
const paidOf = (page, id) => { const p = paySt(page); return p && Object.prototype.hasOwnProperty.call(p.paid, id) ? p.paid[id].cents : null; };
const askOpen = page => !page.$("#askBack").hidden;
const tapRow = async (page, id) => { prow(page, id).click(); await wait(5); };
async function answerAlt(page) { await wait(10); page.$("#askAlt").click(); await wait(10); }
const typeCost = (page, v) => { const i = page.$("#payCost"); i.focus(); i.value = v; i.dispatchEvent(new page.w.Event("input", { bubbles: true })); };
const commitCost = page => { const i = page.$("#payCost"); i.dispatchEvent(new page.w.Event("change", { bubbles: true })); i.blur(); };
const setCost = (page, v) => { typeCost(page, v); commitCost(page); };
const sumText = page => page.$("#paySum").textContent;
const histBack = async page => { const p = new Promise(r => page.w.addEventListener("popstate", () => setTimeout(r, 0), { once: true })); page.w.history.back(); await p; await wait(5); };
// a page on Pay with 12 here (everyone but Алекс)
async function payTwelve(name, opts) { const page = await payPage(name, opts); page.$('[data-att="p72"]').click(); toTab(page, "pay"); return page; }

await test("pay: share and parser (pure)", async () => {
  const name = "pay: share and parser (pure)";
  const page = await payPage(name);
  const R = page.w.rotaPay;
  check(name, R && ["shareCents", "parseEur", "fmtEur", "costText", "dayOf", "dayText", "payView", "payText"].every(k => typeof R[k] === "function"), "window.rotaPay is missing helpers");
  // 1. shareCents: rounded up to the next 50 cents
  const T = [[5000, 10, 500], [5000, 11, 500], [5000, 12, 450], [5000, 13, 400], [5000, 9, 600], [5000, 8, 650], [5000, 7, 750], [5000, 6, 850],
    [5000, 14, 400], [5000, 16, 350], [4750, 10, 500], [4500, 10, 450], [5000, 1, 5000], [1, 3, 50], [0, 10, 0], [5000, 0, 0]];
  for (const [c, n, want] of T) check(name, R.shareCents(c, n) === want, `shareCents(${c}, ${n}) = ${R.shareCents(c, n)}, expected ${want}`);
  let bad = 0, first = "";
  for (let c = 0; c <= 20000; c++) for (let n = 1; n <= 31; n++) {
    const r = R.shareCents(c, n);
    if (r % 50 !== 0 || r * n < c || (r - 50) * n >= c && r > 0) { if (!bad) first = `(${c}, ${n}) = ${r}`; bad++; }
  }
  check(name, bad === 0, `shareCents is wrong for ${bad} of 620,031 cases, first ${first}`);
  // 2. parseEur, costText
  const P = [["50", 5000], ["47,5", 4750], ["47.50", 4750], [" €50 ", 5000], ["50 €", 5000], ["0", 0], ["1000", 100000],
    ["4.555", null], ["abc", null], ["", null], ["47,", null], ["-5", null], ["5000", null], ["1,000.50", null], ["5e1", null]];
  for (const [t, want] of P) check(name, R.parseEur(t) === want, `parseEur("${t}") = ${R.parseEur(t)}, expected ${want}`);
  check(name, R.costText(5000) === "50" && R.costText(4750) === "47.50", `costText: ${R.costText(5000)}, ${R.costText(4750)}`);
  // 3. fmtEur
  for (const [c, want] of [[450, "€4.50"], [5000, "€50.00"], [0, "€0.00"], [5, "€0.05"]]) check(name, R.fmtEur(c) === want, `fmtEur(${c}) = ${R.fmtEur(c)}`);
  // 4. dates: local, no locale
  check(name, R.dayOf(WED) === "2026-12-09" && R.dayText("2026-12-09") === "Wed 9 Dec" && R.dayText("2026-12-02") === "Wed 2 Dec",
    `dayOf/dayText: ${R.dayOf(WED)}, ${R.dayText("2026-12-09")}`);
  check(name, R.dayOf(new Date(2026, 11, 10, 0, 30).getTime()) === "2026-12-10", `00:30 local is ${R.dayOf(new Date(2026, 11, 10, 0, 30).getTime())}`);
  reportErrors(name, page); page.close();
  // the page's own day: a mark at 00:30 local belongs to that local date
  const night = await payTwelve(name, { now: new Date(2026, 11, 10, 0, 30).getTime() });
  await tapRow(night, "p3");
  check(name, paySt(night) && paySt(night).day === "2026-12-10", `a mark at 00:30 on 10 Dec has day ${paySt(night) && paySt(night).day}`);
  return night;
});

await test("pay: basics", async () => {
  const name = "pay: basics";
  const page = await payPage(name);
  page.$('[data-att="p72"]').click();                          // 12 here, both keepers included
  await makeLineups(page);
  toTab(page, "pay");
  check(name, page.tab() === "pay" && page.$('[data-tab="pay"]').getAttribute("aria-selected") === "true", "the Pay tab didn't open from the tab bar");
  check(name, /€4\.50 each/.test(sumText(page)) && /12 people · €50\.00 match/.test(sumText(page)), `summary: "${sumText(page)}"`);
  check(name, /€50\.00 still to collect for the pitch/.test(sumText(page)) && /Paid 0 of 12 · €0\.00 in/.test(sumText(page)), `pitch / progress: "${sumText(page)}"`);
  check(name, isDeepStrictEqual(rowIds(page), TWELVE), `rows not in squad order: ${rowIds(page).join(",")}`);
  check(name, rowIds(page).every(id => prow(page, id).getAttribute("aria-pressed") === "false"), "rows without aria-pressed=false");
  check(name, /Not paid/.test(prow(page, "p3").textContent) && prow(page, "p3").querySelector("b") && prow(page, "p3").querySelector("b").textContent === "€4.50", `unpaid row: "${prow(page, "p3").textContent}"`);
  await tapRow(page, "p3");
  check(name, !askOpen(page), "marking a payment asked");
  check(name, prow(page, "p3").getAttribute("aria-pressed") === "true" && /Paid €4\.50 ✓/.test(prow(page, "p3").textContent), `paid row: "${prow(page, "p3").textContent}"`);
  check(name, rowIds(page).indexOf("p3") === 6, "the row moved when tapped");
  const s1 = paySt(page);
  check(name, s1 && s1.paid.p3 && s1.paid.p3.cents === 450 && s1.paid.p3.name === "Тишо" && s1.share === 450 && s1.day === "2026-12-09", `saved: ${JSON.stringify(s1)}`);
  check(name, /Paid 1 of 12 · €4\.50 in/.test(sumText(page)) && /€45\.50 still to collect/.test(sumText(page)), `after a mark: "${sumText(page)}"`);
  const all = stored(page.w);
  check(name, all.stale === false && !page.$("#results .stale") && all.live == null, `the Pay tab touched the plan: stale ${all.stale}, live ${JSON.stringify(all.live)}`);
  // reload on Pay: the mark is kept, same place
  const again = await payPage(name, { seed: all, history: [{ tab: "pay" }] });
  check(name, again.tab() === "pay" && prow(again, "p3") && prow(again, "p3").getAttribute("aria-pressed") === "true" && rowIds(again).indexOf("p3") === 6, "the mark didn't survive a reload");
  reportErrors(name, page); page.close();
  // tap again: asks; Cancel keeps it; Not paid removes it
  await tapRow(again, "p3");
  check(name, askOpen(again) && again.$("#askMsg").textContent === "Mark Тишо as not paid?" && again.$("#askYes").textContent === "Not paid", `box: "${again.$("#askMsg").textContent}"`);
  check(name, again.$("#askAlt").hidden, "a third button on the unmark box");
  await answer(again, false);
  check(name, paidOf(again, "p3") === 450 && prow(again, "p3").getAttribute("aria-pressed") === "true", "Cancel removed the payment");
  await tapRow(again, "p3"); await answer(again, true);
  check(name, paidOf(again, "p3") === null && prow(again, "p3").getAttribute("aria-pressed") === "false", "Not paid didn't remove the payment");
  const s2 = stored(again.w);
  check(name, s2.stale === false && s2.live == null && !again.$("#results .stale"), "unmarking touched the plan");
  return again;
});

await test("pay: announced price", async () => {
  const name = "pay: announced price";
  const page = await payTwelve(name);
  await tapRow(page, "p3");
  check(name, paySt(page).share === 450, `share after the first mark: ${paySt(page).share}`);
  att(page, "p69");                                            // 11 here: today's numbers give €5.00
  check(name, /With 11 people it would be €5\.00 each\./.test(page.$("#payPrice").textContent) && page.$("#payUse"), `price box: "${page.$("#payPrice").textContent}"`);
  check(name, /Paid €4\.50 ✓/.test(prow(page, "p3").textContent) && /€4\.50 each/.test(sumText(page)), `the paid row or the share changed: "${prow(page, "p3").textContent}"`);
  await tapRow(page, "p10");
  check(name, paidOf(page, "p10") === 450, `a new mark recorded ${paidOf(page, "p10")}, expected the announced 450`);
  await tapRow(page, "p10"); await answer(page, true);          // back to one record
  page.$("#payUse").click(); await wait(5);
  check(name, askOpen(page) && paySt(page).share === 450, "Use changed the share without asking");
  check(name, page.$("#askMsg").textContent === "Change the share to €5.00 for everyone? 1 who paid €4.50 then owes €0.50." && page.$("#askYes").textContent === "Use €5.00",
    `Use box: "${page.$("#askMsg").textContent}"`);
  await answer(page, true);
  const v = pv(page);
  check(name, paySt(page).share === 500 && /owes €0\.50/.test(prow(page, "p3").textContent), `after Use: share ${paySt(page).share}, row "${prow(page, "p3").textContent}"`);
  check(name, v.people === 11 && v.due === 5500 && v.inHere === 450 && v.owed === 5050 && v.back === 0, `numbers: ${JSON.stringify({ people: v.people, due: v.due, inHere: v.inHere, owed: v.owed, back: v.back })}`);
  check(name, !page.$("#payUse"), "the price box stays after Use");
  await tapRow(page, "p4");
  check(name, paidOf(page, "p4") === 500, `a mark after Use recorded ${paidOf(page, "p4")}`);
  // the three-button box
  await tapRow(page, "p3");
  check(name, askOpen(page) && page.$("#askMsg").textContent === "Тишо paid €4.50. The share is now €5.00.", `box: "${page.$("#askMsg").textContent}"`);
  check(name, page.$("#askYes").textContent === "Paid the extra €0.50" && !page.$("#askAlt").hidden && page.$("#askAlt").textContent === "Not paid at all" && hasClass(page.$("#askBtns"), "three"),
    `buttons: "${page.$("#askYes").textContent}", "${page.$("#askAlt").textContent}", stacked ${hasClass(page.$("#askBtns"), "three")}`);
  await answer(page, false);
  check(name, paidOf(page, "p3") === 450, "Cancel changed the record");
  await tapRow(page, "p3"); await answer(page, true);
  check(name, paidOf(page, "p3") === 500 && /Paid €5\.00 ✓/.test(prow(page, "p3").textContent), `"Paid the extra" left ${paidOf(page, "p3")}`);
  reportErrors(name, page); page.close();

  // "Not paid at all"
  const b = await payTwelve(name);
  await tapRow(b, "p3"); att(b, "p69");
  b.$("#payUse").click(); await answer(b, true);
  await tapRow(b, "p3"); await answerAlt(b);
  check(name, paidOf(b, "p3") === null && paySt(b).share === null && paySt(b).day === null, `"Not paid at all": ${JSON.stringify(paySt(b))}`);
  reportErrors(name, b); b.close();

  // the other direction: one more here → €4.00, money back
  const c = await payTwelve(name);
  await tapRow(c, "p3"); att(c, "p72");
  check(name, /With 13 people it would be €4\.00 each\./.test(c.$("#payPrice").textContent), `price box: "${c.$("#payPrice").textContent}"`);
  c.$("#payUse").click(); await wait(5);
  check(name, c.$("#askMsg").textContent === "Change the share to €4.00 for everyone? 1 who paid €4.50 is owed €0.50 back.", `Use box: "${c.$("#askMsg").textContent}"`);
  await answer(c, true);
  check(name, /€0\.50 back/.test(prow(c, "p3").textContent) && pv(c).back === 50 && /€0\.50 to give back/.test(sumText(c)), `row "${prow(c, "p3").textContent}", summary "${sumText(c)}"`);
  await tapRow(c, "p3");
  check(name, c.$("#askYes").textContent === "Gave €0.50 back", `button: "${c.$("#askYes").textContent}"`);
  await answer(c, true);
  check(name, paidOf(c, "p3") === 400, `"Gave €0.50 back" left ${paidOf(c, "p3")}`);
  // the cost changed after a mark
  setCost(c, "60");
  check(name, /With a cost of €60\.00 it would be €5\.00 each\./.test(c.$("#payPrice").textContent), `price box after a cost change: "${c.$("#payPrice").textContent}"`);
  return c;
});

await test("pay: not paying today", async () => {
  const name = "pay: not paying today";
  const page = await payPage(name);
  page.$('[data-att="p72"]').click();
  await makeLineups(page);
  toTab(page, "pay");
  page.$("#payWho").click();
  const chip = page.$('#payChips [data-skip="p23"]');
  check(name, chip && chip.getAttribute("aria-pressed") === "true" && page.d.querySelectorAll("#payChips [data-skip]").length === 12, "no chip panel with everyone here pressed");
  chip.click(); await wait(5);
  check(name, !askOpen(page), "skipping someone who hasn't paid asked");
  check(name, pv(page).people === 11 && /€5\.00 each/.test(sumText(page)) && /11 people/.test(sumText(page)), `after skipping: "${sumText(page)}"`);
  check(name, !prow(page, "p23") && /Not paying: Веско/.test(page.$("#payMore").textContent), `skipped player still a row, or no "Not paying": "${page.$("#payMore").textContent}"`);
  const s = stored(page.w);
  check(name, s.present.p23 === true && s.stale === false && s.pay.skip.p23 === true, `attendance or plan changed: present ${s.present.p23}, stale ${s.stale}`);
  // skip a paid player: asks; the record goes to "Paid, not on the list"
  await tapRow(page, "p3");
  page.$('#payChips [data-skip="p3"]').click(); await wait(5);
  check(name, askOpen(page) && page.$("#askMsg").textContent === "Тишо has paid €5.00. Leave them out of the split anyway? Their payment stays on the sheet.", `box: "${page.$("#askMsg").textContent}"`);
  await answer(page, true);
  check(name, !prow(page, "p3") && /Paid, not on the list:\s*Тишо €5\.00/.test(page.$("#payGone").textContent) && paidOf(page, "p3") === 500, `gone: "${page.$("#payGone").textContent}"`);
  check(name, pv(page).people === 10 && pv(page).inGone === 500, `people ${pv(page).people}, inGone ${pv(page).inGone}`);
  page.$('#payChips [data-skip="p3"]').click(); await wait(5);
  check(name, prow(page, "p3") && prow(page, "p3").getAttribute("aria-pressed") === "true" && !page.$("#payGone").textContent, "unskipping didn't bring the paid row back");
  check(name, stored(page.w).stale === false, "skipping marked the plan out of date");
  return page;
});

await test("pay: paid, not on the list", async () => {
  const name = "pay: paid, not on the list";
  const page = await payTwelve(name);
  await tapRow(page, "p3");
  att(page, "p3");                                             // unticked on Match after paying
  const v = pv(page);
  check(name, !prow(page, "p3") && v.people === 11 && v.inGone === 450 && v.inHere === 0 && v.toPitch === 4550, `numbers: people ${v.people}, inGone ${v.inGone}, toPitch ${v.toPitch}`);
  check(name, /€45\.50 still to collect for the pitch/.test(sumText(page)) && /\+ €4\.50 from people not on the list/.test(sumText(page)), `summary: "${sumText(page)}"`);
  check(name, /€5\.00 each/.test(sumText(page)) || /€4\.50 each/.test(sumText(page)), "no share shown");
  const g = page.$('#payGone [data-gone="p3"]');
  check(name, g && /Тишо €4\.50/.test(g.textContent), `gone button: "${page.$("#payGone").textContent}"`);
  g.click(); await wait(5);
  check(name, page.$("#askMsg").textContent === "Remove Тишо's €4.50 from the sheet?", `box: "${page.$("#askMsg").textContent}"`);
  await answer(page, true);
  check(name, paidOf(page, "p3") === null && !page.$("#payGone").textContent, "the record wasn't removed");
  // removed from the squad: same, with the stored name
  await tapRow(page, "p10");                                   // €5.00: 11 here and no record left, so the share follows again
  toTab(page, "squad"); page.$('[data-del="p10"]').click(); await answer(page, true);
  toTab(page, "pay");
  check(name, /Paid, not on the list:\s*Боби €5\.00/.test(page.$("#payGone").textContent) && pv(page).inGone === 500, `removed player: "${page.$("#payGone").textContent}"`);
  return page;
});

await test("pay: cost box", async () => {
  const name = "pay: cost box";
  const page = await payTwelve(name);
  const inp = page.$("#payCost");
  check(name, inp.value === "50" && inp.getAttribute("inputmode") === "decimal" && inp.type === "text", `cost box: "${inp.value}", ${inp.getAttribute("inputmode")}`);
  typeCost(page, "47,5");
  check(name, paySt(page).cost === 4750 && /€4\.00 each/.test(sumText(page)), `after typing 47,5: cost ${paySt(page).cost}, "${sumText(page)}"`);
  check(name, page.$("#payCost") === inp && page.d.activeElement === inp, "the cost box was replaced or lost the focus while typing");
  check(name, inp.value === "47,5", `the box was rewritten while typing: "${inp.value}"`);
  typeCost(page, "47,");                                       // on the way to another amount: nothing changes
  check(name, paySt(page).cost === 4750 && /€4\.00 each/.test(sumText(page)), "a half-typed amount changed the shares");
  typeCost(page, "47,5");
  const before = [...page.d.querySelectorAll("#payRows [data-pay]")];
  commitCost(page);
  check(name, inp.value === "47.50", `after change the box shows "${inp.value}"`);
  const after = [...page.d.querySelectorAll("#payRows [data-pay]")];
  check(name, after.length === before.length && after.every((b, i) => b === before[i]), "the rows were rebuilt on change (a tap that left the box would be lost)");
  setCost(page, "abc");
  check(name, paySt(page).cost === 4750 && inp.value === "47.50" && page.$("#toast").textContent === "Not an amount. Kept €47.50.", `"abc": cost ${paySt(page).cost}, box "${inp.value}", toast "${page.$("#toast").textContent}"`);
  setCost(page, "5000");
  check(name, paySt(page).cost === 4750 && inp.value === "47.50", `"5000" changed the cost to ${paySt(page).cost}`);
  const again = await payPage(name, { seed: stored(page.w), history: [{ tab: "pay" }] });
  check(name, again.$("#payCost").value === "47.50", `after a reload the box shows "${again.$("#payCost").value}"`);
  reportErrors(name, again); again.close();
  setCost(page, "0");
  check(name, /Nothing to pay\./.test(sumText(page)) && rowIds(page).every(id => prow(page, id).disabled), `cost 0: "${sumText(page)}", rows disabled ${rowIds(page).every(id => prow(page, id).disabled)}`);
  check(name, paySt(page).cost === 0, `cost 0 saved as ${paySt(page).cost}`);
  return page;
});

await test("pay: the sheet's day", async () => {
  const name = "pay: the sheet's day";
  const page = await payTwelve(name);
  await tapRow(page, "p3"); await tapRow(page, "p10");
  check(name, paySt(page).day === "2026-12-09" && page.$("#payFrozen").hidden && page.$("#payToMatch"), "day not set, or a frozen box on the same day");
  page.now = THU;                                              // the next day: attendance for the next match
  toTab(page, "match"); page.$("#allOut").click();
  for (const id of ["p4", "p5", "p13"]) page.$(`[data-att="${id}"]`).click();
  toTab(page, "pay");
  check(name, isDeepStrictEqual(rowIds(page), TWELVE), `the frozen sheet followed Match: ${rowIds(page).join(",")}`);
  check(name, !page.$("#payFrozen").hidden && page.$("#payFrozen").textContent.includes("Sheet from Wed 9 Dec. Attendance changes on Match don't change it."), `frozen box: "${page.$("#payFrozen").textContent}"`);
  check(name, !page.$("#payToMatch"), "the Match link shows on a frozen sheet");
  await tapRow(page, "p18");
  check(name, paidOf(page, "p18") === 450, "a late payment couldn't be marked on the frozen sheet");
  page.$("#payClearTop").click(); await wait(5);
  check(name, page.$("#askMsg").textContent === "Clear the sheet from Wed 9 Dec? The cost stays €50.00." && page.$("#askYes").textContent === "Clear marks", `box: "${page.$("#askMsg").textContent}"`);
  await answer(page, true);
  const s = paySt(page);
  check(name, isDeepStrictEqual(rowIds(page), ["p4", "p5", "p13"]) && page.$("#payFrozen").hidden, `after Clear marks: ${rowIds(page).join(",")}`);
  check(name, s.day === null && s.share === null && s.list === null && isDeepStrictEqual(s.skip, {}) && isDeepStrictEqual(s.paid, {}) && s.cost === 5000, `after Clear marks: ${JSON.stringify(s)}`);
  // the only record removed: no day, no share
  await tapRow(page, "p4");
  check(name, paySt(page).day === "2026-12-10" && paySt(page).share === 1700, `a mark on Thursday: ${JSON.stringify(paySt(page))}`);
  await tapRow(page, "p4"); await answer(page, true);
  check(name, paySt(page).day === null && paySt(page).share === null, `after the only record went: day ${paySt(page).day}, share ${paySt(page).share}`);
  // left open on Pay overnight: the frozen box comes with the next visibilitychange
  await tapRow(page, "p4");
  page.now = new Date(2026, 11, 11, 8).getTime();
  page.tick();
  check(name, !page.$("#payFrozen").hidden && /Sheet from Thu 10 Dec/.test(page.$("#payFrozen").textContent), "the frozen box didn't appear when the page was shown again");
  // Clear marks on today's sheet: its own wording, in the button row
  const t = await payTwelve(name, { now: THU });
  await tapRow(t, "p3");
  t.$("#payClear").click(); await wait(5);
  check(name, t.$("#askMsg").textContent === "Clear the payment sheet? The cost stays €50.00.", `box: "${t.$("#askMsg").textContent}"`);
  await answer(t, true);
  check(name, paidOf(t, "p3") === null && paySt(t).day === null, "Clear marks didn't clear today's sheet");
  reportErrors(name, t); t.close();
  return page;
});

await test("pay: late arrival", async () => {
  const name = "pay: late arrival";
  const page = await payPage(name);
  page.$('[data-att="p72"]').click();
  await makeLineups(page);
  page.$("#goLive").click();
  await kickOff(page);
  page.$("#lvLate").click();
  page.$('[data-pick="p72"]').click(); await answer(page, true);
  const s = stored(page.w);
  check(name, s.result.players.some(p => p.id === "p72"), "the late arrival wasn't added to the plan");
  check(name, s.present.p72 === true && s.stale === false, `late arrival: present ${s.present.p72}, stale ${s.stale}`);
  toTab(page, "pay");
  check(name, prow(page, "p72") && pv(page).people === 13 && /€4\.00 each/.test(sumText(page)), `the late arrival isn't on Pay: "${sumText(page)}"`);
  return page;
});

await test("pay: group-chat text", async () => {
  const name = "pay: group-chat text";
  const page = await payPage(name);
  present(page, ["p3", "p10", "p8", "p18", "p69"]);
  toTab(page, "pay");
  setCost(page, "20");
  for (const id of ["p3", "p10", "p69"]) await tapRow(page, id);      // €4.00 each with five
  att(page, "p69");                                              // Динко paid and is no longer here
  page.$("#payUse").click(); await answer(page, true);           // €5.00 with four
  await tapRow(page, "p10"); await answer(page, true);           // Боби paid the extra
  const want = ["Pitch money · Wed 9 Dec", "€5.00 each (€20.00, 4 people)", "Not paid yet (2): Ясен, Ники", "Paid (2): Тишо, Боби",
    "Still owe €1.00: Тишо", "Paid, not on the list: Динко €4.00"].join("\n");
  const text = page.w.rotaPay.payText();
  check(name, text === want, `text:\n${text}\nexpected:\n${want}`);
  check(name, !/[_*]/.test(text), "the text has _ or *");
  page.$("#payCopy").click(); await flush();
  check(name, page.clipboardText === want && /Copied/.test(page.$("#toast").textContent), `copied: "${page.clipboardText}"`);
  check(name, !page.$("#payShare"), "Share shows although this phone can't share");
  reportErrors(name, page); page.close();
  // everyone paid; rounded up; Share
  const all = await payTwelve(name, { share: true });
  check(name, /^Pitch money · Wed 9 Dec\n€4\.50 each \(€50\.00, 12 people, rounded up: €4\.00 over\)\nNot paid yet \(12\): Жорката, Веско, /.test(all.w.rotaPay.payText()), `text: "${all.w.rotaPay.payText()}"`);
  for (const id of TWELVE) await tapRow(all, id);
  check(name, all.w.rotaPay.payText() === "Pitch money · Wed 9 Dec\n€4.50 each (€50.00, 12 people, rounded up: €4.00 over)\nEveryone has paid.", `everyone paid: "${all.w.rotaPay.payText()}"`);
  check(name, /Everyone has paid · €54\.00/.test(sumText(all)) && /Pitch covered · €4\.00 over/.test(sumText(all)) && hasClass(all.$("#payCopy"), "solid"), `everyone paid on the tab: "${sumText(all)}"`);
  all.$("#payShare").click(); await flush();
  check(name, all.shared.length === 1 && all.shared[0].title === "Pitch money" && all.shared[0].text === all.w.rotaPay.payText(), `shared: ${JSON.stringify(all.shared[0])}`);
  // an empty list: Copy and Share disabled
  toTab(all, "match"); all.$("#allOut").click(); toTab(all, "pay");
  check(name, all.$("#payCopy").disabled && all.$("#payShare").disabled, "Copy or Share enabled with nobody on the list");
  check(name, /Mark who's here on the Match tab first\./.test(sumText(all)) && all.$("#payHere"), `empty list: "${sumText(all)}"`);
  all.$("#payHere").click();
  check(name, all.tab() === "match", "Who's here didn't open Match");
  reportErrors(name, all); all.close();
  // a copy that fails opens the copy-by-hand box
  const no = await payTwelve(name, { clipboard: false, execCommandResult: false });
  no.$("#payCopy").click(); await flush();
  check(name, visibleInPage(no.$("#textBox")) && no.$("#tbText").value.startsWith("Pitch money"), "no copy-by-hand box when copying failed");
  return no;
});

await test("pay: history", async () => {
  const name = "pay: history";
  const page = await payPage(name);
  toTab(page, "pay");
  await histBack(page);
  check(name, page.tab() === "match", `Back from Pay went to ${page.tab()}`);
  toTab(page, "pay");
  toTab(page, "match"); await wait(10);
  check(name, page.tab() === "match" && page.w.history.state && page.w.history.state.tab === "match", `on Pay, the Match tab: tab ${page.tab()}, history ${JSON.stringify(page.w.history.state)}`);
  reportErrors(name, page); page.close();
  const h = await payPage(name);
  for (const t of ["pay", "squad", "pay", "live"]) toTab(h, t);
  check(name, h.w.history.length === 2 && h.tab() === "live", `Match → Pay → Squad → Pay → Live: history length ${h.w.history.length}`);
  reportErrors(name, h); h.close();
  const r = await payPage(name, { history: [{ tab: "pay" }] });
  check(name, r.tab() === "pay" && r.w.history.length === 2 && r.w.history.state.tab === "pay", `reload on Pay: tab ${r.tab()}, length ${r.w.history.length}`);
  reportErrors(name, r); r.close();
  const md = await payPage(name, { history: [{ tab: "pay" }, { tab: "pay", modal: true }] }); await wait(20);
  check(name, md.tab() === "pay" && md.w.history.state && md.w.history.state.tab === "pay" && !md.w.history.state.modal, "reload on Pay with a box open: not on the Pay entry");
  await histBack(md);
  check(name, md.tab() === "match", `Back after a reload with a box open went to ${md.tab()}`);
  reportErrors(name, md); md.close();
  // a dialog on Pay, then Back
  const d = await payTwelve(name);
  await tapRow(d, "p3"); await tapRow(d, "p3");
  check(name, askOpen(d) && d.w.history.state && d.w.history.state.modal && d.w.history.state.tab === "pay", `the box's history entry: ${JSON.stringify(d.w.history.state)}`);
  await histBack(d);
  check(name, !askOpen(d) && d.tab() === "pay" && paidOf(d, "p3") === 450, `Back with a box open on Pay: open ${askOpen(d)}, tab ${d.tab()}, record ${paidOf(d, "p3")}`);
  reportErrors(name, d); d.close();
  // a reload during a match opens Live, also from Pay
  const s = await savedPlan();
  const live = await payPage(name, { seed: { ...s, live: liveAt(WED - 60000) }, history: [{ tab: "pay" }] });
  check(name, live.tab() === "live", `a reload on Pay during a match opened ${live.tab()}`);
  return live;
});

await test("pay: saved data", async () => {
  const name = "pay: saved data";
  const s = await savedState();
  const DEF = { cost: 5000, share: null, basis: null, day: null, list: null, skip: {}, paid: {} };
  const load = async pay => { const seed = { ...s }; if (pay === undefined) delete seed.pay; else seed.pay = pay;
    const p = await payPage(name, { seed }); toTab(p, "pay"); p.$("#allIn").click(); return p; };
  for (const bad of [undefined, "x", [], null, 7]) {
    const p = await load(bad);
    check(name, isDeepStrictEqual(paySt(p), DEF), `pay ${JSON.stringify(bad)} → ${JSON.stringify(paySt(p))}`);
    reportErrors(name, p); p.close();
  }
  const g = await load({ cost: "x", share: -5, day: "yesterday", list: {}, skip: [], paid: { p3: { cents: "x", name: "Т" }, p10: { cents: 450, name: 5 } } });
  const gs = paySt(g);
  check(name, gs.cost === 5000 && gs.day === null && gs.list === null && isDeepStrictEqual(gs.skip, {}) && !("p3" in gs.paid) && gs.paid.p10 && gs.paid.p10.name === "", `garbage repaired: ${JSON.stringify(gs)}`);
  check(name, gs.share === null, `share -5 kept: ${gs.share}`);
  check(name, !/NaN|undefined/.test(g.$("#tab-pay").textContent), `the tab shows NaN/undefined: "${g.$("#tab-pay").textContent}"`);
  reportErrors(name, g); g.close();
  // paid: [] is repaired, so a new mark is saved
  const a = await load({ ...DEF, paid: [] });
  await tapRow(a, "p3");
  check(name, paidOf(a, "p3") === 400 && !Array.isArray(paySt(a).paid), `with paid: [] a mark wasn't saved: ${JSON.stringify(paySt(a))}`);
  reportErrors(name, a); a.close();
  // only a record with no other record left: share and day go
  const lone = await load({ ...DEF, share: 450, day: "2026-12-09", paid: { p3: { cents: "x" } } });
  check(name, paySt(lone).share === null && paySt(lone).day === null, `no records but share/day kept: ${JSON.stringify(paySt(lone))}`);
  reportErrors(name, lone); lone.close();
  // ids "constructor" and "toString" (they pass Restore's id pattern) are not paid
  const odd = { ...s, squad: s.squad.concat([{ id: "constructor", num: 90, name: "Ко", pos: "FWD", alt: [], pr: "normal" }, { id: "toString", num: 91, name: "То", pos: "FWD", alt: [], pr: "normal" }]),
    present: { ...s.present, constructor: true, toString: true } };
  delete odd.pay;
  const o = await payPage(name, { seed: odd }); toTab(o, "pay");
  check(name, prow(o, "constructor") && prow(o, "constructor").getAttribute("aria-pressed") === "false" && prow(o, "toString").getAttribute("aria-pressed") === "false" && pv(o).paidCount === 0,
    `"constructor"/"toString" read as paid: ${pv(o).paidCount}`);
  await tapRow(o, "constructor");
  check(name, paidOf(o, "constructor") === shareOf(15), `marking "constructor": ${JSON.stringify(paySt(o).paid)}`);
  return o;
});
function shareOf(n) { return Math.ceil(5000 / (n * 50)) * 50; }

await test("pay: banner", async () => {
  const name = "pay: banner";
  const page = await livePage(name, { now: WED });
  await kickOff(page);
  const r = stored(page.w).result, first = r.shifts[changeStarts(r)[0]].start, hs = halfSecOf(r);
  toTab(page, "pay");
  goTo(page, first * 60 + 1);
  check(name, page.tab() === "pay" && !page.$("#banner").hidden && hasClass(page.$("#banner"), "now"), `no Change now banner on Pay: "${page.$("#banner").className}"`);
  page.$("#banner button").click();
  check(name, page.tab() === "live", "the banner didn't open Live from Pay");
  page.$("#lvDone").click();
  toTab(page, "pay");
  goTo(page, hs + 1);
  check(name, hasClass(page.$("#banner"), "ht") && /Half-time/.test(page.$("#banner").textContent), `no half-time banner on Pay: "${page.$("#banner").textContent}"`);
  reportErrors(name, page); page.close();
  const up = await payPage(name, { sw: "waiting" }); await wait(10);
  toTab(up, "pay");
  check(name, hasClass(up.$("#banner"), "update") && /New version/.test(up.$("#banner").textContent), `no update banner on Pay: "${up.$("#banner").textContent}"`);
  return up;
});

await test("pay: names escaped", async () => {
  const name = "pay: names escaped";
  const evil = '"><img src=x onerror=alert(1)>';
  const page = await payTwelve(name);
  toTab(page, "squad");
  const n = page.d.querySelector('.prow[data-id="p3"] .name'); n.value = evil; n.dispatchEvent(new page.w.Event("input", { bubbles: true }));
  toTab(page, "pay");
  check(name, prow(page, "p3").querySelector(".pn").textContent === evil && page.d.querySelectorAll("img").length === 0, `row: "${prow(page, "p3").innerHTML}"`);
  await tapRow(page, "p3");
  page.$("#payWho").click();
  check(name, page.$('#payChips [data-skip="p3"]').textContent.includes(evil) && page.d.querySelectorAll("img").length === 0, "the skip chip wrote the name as HTML");
  await tapRow(page, "p3");
  check(name, page.$("#askMsg").textContent === `Mark ${evil} as not paid?` && page.d.querySelectorAll("img").length === 0, `box: "${page.$("#askMsg").innerHTML}"`);
  await answer(page, false);
  page.$('#payChips [data-skip="p3"]').click(); await answer(page, true);          // skipped: listed as "Not paying"
  check(name, page.$("#payMore").textContent.includes(`Not paying: ${evil}`) && page.d.querySelectorAll("img").length === 0, "\"Not paying\" wrote the name as HTML");
  page.$('#payChips [data-skip="p3"]').click();
  toTab(page, "squad"); page.$('[data-del="p3"]').click(); await answer(page, true);
  toTab(page, "pay");
  check(name, page.$('#payGone [data-gone="p3"]') && page.$('#payGone [data-gone="p3"]').textContent === `${evil} €4.50` && page.d.querySelectorAll("img").length === 0,
    `"Paid, not on the list": "${page.$("#payGone").innerHTML}"`);
  return page;
});

await test("pay: backup and squad reset", async () => {
  const name = "pay: backup and squad reset";
  const page = await payTwelve(name);
  await tapRow(page, "p3");
  page.$("#payWho").click(); page.$('#payChips [data-skip="p23"]').click(); await wait(5);
  const keep = p => ({ cost: p.cost, share: p.share, day: p.day, skip: p.skip, paid: p.paid });
  const before = keep(paySt(page));
  toTab(page, "squad");
  page.$("#backup").click(); await flush(); await flush();
  const code = page.clipboardText || "";
  let decoded = null; try { decoded = JSON.parse(Buffer.from(code.slice(6), "base64url").toString("utf8")); } catch (e) {}
  check(name, decoded && decoded.squad && !("pay" in decoded), `the backup line: ${decoded ? Object.keys(decoded).join(",") : code.slice(0, 30)}`);
  page.$("#restore").click();
  page.$("#tbText").value = code; page.$("#tbText").dispatchEvent(new page.w.Event("input", { bubbles: true }));
  page.$("#tbOk").click(); await answer(page, true);
  check(name, isDeepStrictEqual(keep(paySt(page)), before), `Restore changed the sheet: ${JSON.stringify(paySt(page))}`);
  page.$("#resetSquad").click(); await answer(page, true);
  check(name, isDeepStrictEqual(keep(paySt(page)), before), `Reset squad changed the sheet: ${JSON.stringify(paySt(page))}`);
  toTab(page, "pay");
  check(name, pv(page).people === 12 && prow(page, "p3").getAttribute("aria-pressed") === "true", `after Reset (13 here, Веско skipped): ${pv(page).people} people`);
  return page;
});

await test("pay: ask with two and three buttons", async () => {
  const name = "pay: ask with two and three buttons";
  const page = await payPage(name);
  toTab(page, "squad");
  page.$('[data-del="p72"]').click(); await wait(5);
  check(name, askOpen(page) && page.$("#askAlt").hidden && !hasClass(page.$("#askBtns"), "three") && page.$("#askYes").textContent === "Remove", "the squad's delete box isn't the two-button box");
  await answer(page, false);
  check(name, stored(page.w) === null || stored(page.w).squad.some(p => p.id === "p72"), "Cancel removed the player");
  // three buttons, then a two-button box again: the third button is gone
  toTab(page, "pay");
  await tapRow(page, "p3"); att(page, "p72"); page.$("#payUse").click(); await answer(page, true);
  await tapRow(page, "p3");
  check(name, !page.$("#askAlt").hidden && hasClass(page.$("#askBtns"), "three"), "the three-button box isn't stacked");
  await answer(page, false);
  page.$("#payClear").click(); await wait(5);
  check(name, page.$("#askAlt").hidden && !hasClass(page.$("#askBtns"), "three"), "the third button stays on the next box");
  await answer(page, false);
  return page;
});

// I6: a random sequence of everything the coach can do on Pay (and attendance), checking the books after each step
await test("pay: random sequence", async () => {
  const name = "pay: random sequence";
  let seed = 20261209;
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const page = await payPage(name);
  toTab(page, "pay");
  const visible = page => ["#payFrozen", "#payPrice", "#paySum", "#payRows", "#payGone"].map(s => page.$(s).hidden ? "" : page.$(s).textContent).join("|") + "|" + page.$("#payCost").value;
  const counts = {};
  let reopened = 0;
  for (let step = 0; step < 300 && failures.length < 200; step++) {
    const v0 = pv(page);
    const unpaid = v0.rows.filter(r => !r.rec), atShare = v0.rows.filter(r => r.rec && r.rec.cents === v0.share), differ = v0.rows.filter(r => r.rec && r.rec.cents !== v0.share);
    const acts = ["mark", "mark", "mark", "unmark", "topup", "notpaid", "use", "tick", "tick", "skip", "cost"];
    const act = pick(acts), zero = v0.cost === 0 || v0.share === 0;
    let ran = true;
    if (act === "mark" && unpaid.length && !zero) await tapRow(page, pick(unpaid).id);
    else if (act === "unmark" && atShare.length) { await tapRow(page, pick(atShare).id); await answer(page, true); }
    else if (act === "topup" && differ.length) { await tapRow(page, pick(differ).id); await answer(page, true); }
    else if (act === "notpaid" && differ.length) { await tapRow(page, pick(differ).id); await answerAlt(page); }
    else if (act === "use" && page.$("#payUse")) { page.$("#payUse").click(); await answer(page, true); }
    else if (act === "tick") att(page, pick(SQUAD_ORDER));
    else if (act === "skip" && v0.cands.length) {
      if (!page.$("#payChips")) page.$("#payWho").click();
      page.$(`#payChips [data-skip="${pick(v0.cands).id}"]`).click(); await wait(5);
      if (askOpen(page)) await answer(page, true);
    }
    else if (act === "cost") setCost(page, pick(["50", "45", "60", "47,5", "20", "100", "0", "55.5"]));
    else ran = false;
    if (ran) counts[act] = (counts[act] || 0) + 1;
    if (askOpen(page)) { fail(name, `step ${step} (${act}): a box stayed open: "${page.$("#askMsg").textContent}"`); await answer(page, false); }
    const v = pv(page);
    if (v.inHere + v.owed - v.back !== v.due) fail(name, `step ${step} (${act}): inHere ${v.inHere} + owed ${v.owed} − back ${v.back} ≠ due ${v.due}`);
    for (const k of ["cost", "people", "calc", "share", "due", "inHere", "inGone", "owed", "back", "paidCount"])
      if (!Number.isInteger(v[k]) || v[k] < 0) fail(name, `step ${step} (${act}): ${k} = ${v[k]}`);
    if (!Number.isInteger(v.toPitch) || v.toPitch !== v.cost - v.inHere - v.inGone) fail(name, `step ${step} (${act}): toPitch ${v.toPitch}`);
    v.rows.concat(v.gone).forEach(r => { const c = r.rec ? r.rec.cents : r.cents; if (c !== undefined && (!Number.isInteger(c) || c < 0)) fail(name, `step ${step}: a record of ${c}`); });
    if (/NaN|undefined|null/.test(page.$("#tab-pay").textContent)) fail(name, `step ${step} (${act}): "${page.$("#tab-pay").textContent.replace(/\s+/g, " ").slice(0, 200)}"`);
    if (step % 10 === 9) {                                       // the saved state reopens to the same tab
      const again = openPage({ now: page.now, seed: stored(page.w), history: [{ tab: "pay" }] }); await wait(10);
      if (visible(again) !== visible(page)) fail(name, `step ${step}: reopened "${visible(again)}" ≠ "${visible(page)}"`);
      reportErrors(name, again); again.close(); reopened++;
    }
  }
  check(name, Object.keys(counts).length === 8 && reopened === 30, `not every action ran: ${JSON.stringify(counts)}, reopened ${reopened}`);
  return page;
});
if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;

console.table(rows);
if (failures.length) {
  console.error(`\nFAILED (${failures.length}):\n- ` + failures.join("\n- "));
  process.exit(1);
}
console.log(`\nAll checks passed (${RUNS} runs per scenario).`);
process.exit(0);
