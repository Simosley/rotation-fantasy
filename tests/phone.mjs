// Rotation board – phone layout check in real (headless) Chrome. Not part of `npm test`.
// First time:  npm i --no-save playwright-core
// Run:         npm run check:phone      (CHROME_PATH=... to use another Chrome)
// Serves the repository's parent folder, so the app lives at http://localhost:8099/rotation-fantasy/
// like on GitHub Pages. At 320 × 568 (small iPhone), 320, 375 and 412 px wide, 375 px in dark mode and
// 568 × 320 landscape, on Match (lineups made), Squad and Live (clock running) it checks: no sideways
// scrolling, every button/select/input/summary at least 44 × 44 px, inputs at 16 px or more, the Done
// button of "Change now" on screen without scrolling (portrait), no console errors, the service worker's
// scope, and that nothing is loaded from another website. Also the locked-screen test block in Match settings
// (idle, Test A running, a result line), and the Pay tab (spec 03): the four tabs on one row, three rows marked,
// one of them unticked on Match, the new share used (two rows owe), no row text cut off, the three-button box,
// a cost typed and a row tapped straight away, Pay with the clock banner and at 150% text.
// Screenshots go to tests/screens/.
//
// Then the update part (spec 02, section 3), at 375 × 667: it never touches the repository. It copies the app
// (index.html, sw.js, manifest, icons, fonts) to a temp folder (APP_DIR=<folder> copies another folder instead,
// for deliberate breaks), serves it on PORT + 1, edits the copy and checks: a page update with one Reload tap,
// no update banner during a match, a new worker with a new cache, a new worker in the same cache, one Reload tap
// while the old worker's page check hangs (with and without "dropChecks"), and offline after the update.
// PARTS=layout or PARTS=update runs one part only (default: both).

import { createServer } from "node:http";
import { readFile, writeFile, mkdir, mkdtemp, stat, cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve, extname, sep, basename } from "node:path";

let chromium;
try { ({ chromium } = await import("playwright-core")); }
catch { console.error("playwright-core is missing. Run: npm i --no-save playwright-core"); process.exit(2); }

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const parent = resolve(repo, "..");
const app = basename(repo);
const PORT = +(process.env.PORT || 8099);
const BASE = `http://localhost:${PORT}/${encodeURIComponent(app)}/`;
const SHOTS = join(here, "screens");
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const PARTS = (process.env.PARTS || "layout,update").split(",");
// a small static server for folder `root` (no caching), like GitHub Pages: folder URLs need a trailing slash and
// serve index.html. While `holdPage` is on, requests for the app's page (pagePaths) are held unanswered;
// release() answers them, close() drops them.
function makeServer(root, port, pagePaths = []) {
  const srv = { holdPage: false, held: [] };
  const answer = async (req, res) => {
    try {
      const url = new URL(req.url, `http://localhost:${port}/`);
      let file = resolve(root, "." + decodeURIComponent(url.pathname));
      if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      let st = await stat(file).catch(() => null);
      if (st && st.isDirectory()) {
        if (!url.pathname.endsWith("/")) { res.writeHead(301, { Location: url.pathname + "/" }).end(); return; }
        file = join(file, "index.html"); st = await stat(file).catch(() => null);
      }
      if (!st) { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); return; }
      const body = await readFile(file);
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (e) { try { res.writeHead(500).end(String(e)); } catch {} }
  };
  srv.server = createServer((req, res) => {
    const path = new URL(req.url, `http://localhost:${port}/`).pathname;
    if (srv.holdPage && pagePaths.includes(path)) { srv.held.push([req, res]); return; }
    answer(req, res);
  });
  srv.listen = () => new Promise((ok, bad) => srv.server.once("error", bad).listen(port, "127.0.0.1", ok));
  srv.release = () => { srv.holdPage = false; srv.held.splice(0).forEach(([q, r]) => answer(q, r)); };
  srv.close = () => { srv.holdPage = false; srv.held.splice(0).forEach(([, r]) => { try { r.destroy(); } catch {} });
    srv.server.closeAllConnections && srv.server.closeAllConnections(); srv.server.close(); };
  return srv;
}
const server = makeServer(parent, PORT);
if (PARTS.includes("layout")) await server.listen();

// a request that stays on this machine (blob: and data: URLs are made by the page itself)
const isLocal = u => /^(blob|data):/.test(u) || ["localhost", "127.0.0.1"].includes(new URL(u).hostname);
const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};
const VIEWPORTS = [
  { tag: "320x568", width: 320, height: 568, ua: UA.iphone },                 // iPhone SE (1st gen) size
  { tag: "320", width: 320, height: 640, ua: UA.iphone },
  { tag: "375", width: 375, height: 667, ua: UA.iphone },
  { tag: "412", width: 412, height: 915, ua: UA.android },
  { tag: "375-dark", width: 375, height: 667, ua: UA.iphone, dark: true },
  { tag: "568x320", width: 568, height: 320, ua: UA.iphone, landscape: true },
];

const problems = [];
await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, headless: true });

// measured inside the page: sideways scroll, small tap targets, small input text
function measure() {
  const out = { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, small: [], fonts: [] };
  const label = e => (e.id ? "#" + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).join(".") : ""))
    + ` "${(e.textContent || e.value || e.getAttribute("aria-label") || "").trim().slice(0, 24)}"`;
  for (const e of document.querySelectorAll("button, select, input, textarea, summary, [role=tab]")) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (!r.width || !r.height || cs.visibility === "hidden") continue;
    if (r.width < 43.5 || r.height < 43.5) out.small.push(`${label(e)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && parseFloat(cs.fontSize) < 16) out.fonts.push(`${label(e)} ${cs.fontSize}`);
  }
  return out;
}

for (const vp of PARTS.includes("layout") ? VIEWPORTS : []) {
  const tag = vp.tag;
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: vp.ua,
    colorScheme: vp.dark ? "dark" : "light" });
  const page = await ctx.newPage();
  const errors = [], outside = [];
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", e => errors.push(e.message));
  ctx.on("request", r => { if (!isLocal(r.url())) outside.push(r.url()); });

  await page.goto(BASE, { waitUntil: "load" });
  const scope = await page.evaluate(() => navigator.serviceWorker ? navigator.serviceWorker.ready.then(r => r.scope) : "no service worker");
  if (!String(scope).endsWith(`/${encodeURIComponent(app)}/`)) problems.push(`${tag}: service worker scope is ${scope}`);
  await page.evaluate(() => document.fonts && document.fonts.ready);

  const check = async (where, file, fullPage = true) => {
    await page.evaluate(() => document.fonts && document.fonts.ready);
    const m = await page.evaluate(measure);
    if (m.scrollWidth > m.innerWidth) problems.push(`${tag} ${where}: sideways scrolling (${m.scrollWidth} > ${m.innerWidth})`);
    m.small.forEach(s => problems.push(`${tag} ${where}: tap target under 44 px: ${s}`));
    m.fonts.forEach(s => problems.push(`${tag} ${where}: input text under 16 px: ${s}`));
    await page.screenshot({ path: join(SHOTS, `${vp.tag}-${file}.png`), fullPage });
  };

  // a long name, to see it wrap to two lines in the pitch tokens
  await page.click('[data-tab="squad"]');
  await page.fill('.prow[data-id="p72"] .name', "Александър Петров-Стоянов");
  await page.click('[data-tab="match"]');
  // Match: settings open, lineups made
  await page.evaluate(() => { document.querySelector("#settingsPanel").open = true; });
  await page.click("#generate");
  await page.waitForFunction(() => { const g = document.querySelector("#generate"); return !g.disabled && g.textContent === "Make lineups" && !document.querySelector("#results").hidden; });
  await page.waitForTimeout(2500);                             // let the pitch tokens finish their entrance animation
  await page.evaluate(() => window.scrollTo(0, 0));
  await check("Match", "1-match");
  // the locked-screen test block: idle, Test A running, a result line (it must wrap at 320 px)
  const lockShot = async (where, file) => {
    await check(where, file, false);
    // the sticky header would cover the block's first lines in the shot: hidden for the screenshot only (the checks above saw it)
    await page.locator("#lockTest").screenshot({ path: join(SHOTS, `${vp.tag}-${file}-block.png`), style: ".top{visibility:hidden}" });
    const wide = await page.evaluate(() => [...document.querySelectorAll("#lockTest p, #lockTest .lt-run")].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.className || e.tagName));
    wide.forEach(w => problems.push(`${tag} ${where}: text doesn't wrap: ${w}`));
  };
  await page.evaluate(() => { const d = document.querySelector("#lockTest"); d.open = true; d.scrollIntoView({ block: "start" }); });
  const lockIdle = await page.evaluate(() => ["#ltA", "#ltB", "#ltC"].filter(s => { const b = document.querySelector(s); return b && !b.hidden && !b.disabled; }).length);
  if (lockIdle !== 3) problems.push(`${tag} Lock test: ${lockIdle} of 3 test buttons usable`);
  await lockShot("Lock test idle", "1b-lock-idle");
  await page.click("#ltA");
  try {
    await page.waitForFunction(() => !document.querySelector("#ltRun").hidden && /^Test A running \(65 seconds\)… lock the phone now\.$/.test(document.querySelector("#ltRunText").textContent), null, { timeout: 5000 });
    await lockShot("Lock test running", "1c-lock-running");
    await page.click("#ltStop");
    await page.waitForFunction(() => /^Test A · .*stopped at \d+ s\.$/.test(document.querySelector("#ltLines").textContent), null, { timeout: 5000 });
    await lockShot("Lock test result", "1d-lock-result");
  } catch (e) { problems.push(`${tag} Lock test: Test A didn't run and stop (${e.message.split("\n")[0]}): "${await page.evaluate(() => document.querySelector("#lockTest").textContent.replace(/\s+/g, " ").slice(-160))}"`); }
  if (vp.tag === "375") {        // Tests B and C in real Chrome: the WAV decodes and plays ("playing"), the test runs and stops
    for (const m of ["B", "C"]) {
      try {
        await page.click(`#lt${m}`);
        await page.waitForFunction(m => !document.querySelector("#ltRun").hidden && document.querySelector("#ltRunText").textContent.startsWith(`Test ${m} running`), m, { timeout: 5000 });
        const playing = m => { const r = JSON.parse(localStorage.getItem("sixaside-rotation-v2")).ui.lockTest[m]; return !!r && r.running && r.events.some(e => e[1] === "playing"); };
        await page.waitForFunction(playing, m, { timeout: 5000 }).catch(async () => {
          throw new Error(`no "playing" track event within 5 s: ${await page.evaluate(m => JSON.stringify(JSON.parse(localStorage.getItem("sixaside-rotation-v2")).ui.lockTest[m]), m)}`); });
        await page.click("#ltStop");
        await page.waitForFunction(m => new RegExp(`Test ${m} · .*stopped at \\d+ s`).test(document.querySelector("#ltLines").textContent), m, { timeout: 5000 });
      } catch (e) {
        problems.push(`${tag} Lock test ${m}: ${e.message.split("\n")[0]}`);
        if (await page.isVisible("#ltStop")) await page.click("#ltStop");
      }
    }
    console.log(`${tag}: lock-test lines: ${await page.evaluate(() => [...document.querySelectorAll("#ltLines p")].map(p => p.textContent).join(" / "))}`);
  }
  await page.evaluate(() => { document.querySelector("#lockTest").open = false; window.scrollTo(0, 0); });
  // Squad
  await page.click('[data-tab="squad"]');
  await check("Squad", "2-squad");
  // Restore box
  await page.click("#restore");
  await page.fill("#tbText", "hello");
  await check("Restore box", "3-restore", false);
  await page.click("#tbCancel");
  // Pay (spec 03), reached by taps: mark three rows, untick one of them on Match, Use the new share (two rows owe)
  await page.click('[data-tab="pay"]');
  const tops = await page.evaluate(() => [...document.querySelectorAll(".tabs [data-tab]")].map(b => Math.round(b.getBoundingClientRect().top)));
  if (tops.length !== 4 || new Set(tops).size !== 1) problems.push(`${tag} Pay: the four tabs aren't on one row (tops ${tops.join(", ")})`);
  const payCut = () => page.evaluate(() => [...document.querySelectorAll("#tab-pay .payrow, #tab-pay .payrow span:not(.diff), #tab-pay p, #tab-pay .pay-each, #tab-pay button, #tab-pay .stale")]
    .filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => `${e.className || e.tagName} "${e.textContent.trim().slice(0, 30)}"`));
  try {
    for (const id of ["p3", "p10", "p8"]) await page.tap(`[data-pay="${id}"]`);
    await page.click('[data-tab="match"]');
    await page.click('[data-att="p8"]');
    await page.click('[data-tab="pay"]');
    await page.click("#payUse");
    await page.waitForFunction(() => !document.querySelector("#askBack").hidden, null, { timeout: 2000 });
    await page.click("#askYes");
    const owe = await page.evaluate(() => [...document.querySelectorAll("#payRows .payrow")].filter(b => /owes €/.test(b.textContent)).length);
    if (owe !== 2) problems.push(`${tag} Pay: ${owe} rows owe after Use, expected 2`);
    (await payCut()).forEach(w => problems.push(`${tag} Pay: text cut off: ${w}`));
    await page.evaluate(() => window.scrollTo(0, 0));
    await check("Pay", "8-pay");
    // the three-button box (a row that owes)
    await page.tap('[data-pay="p3"]');
    await page.waitForFunction(() => !document.querySelector("#askAlt").hidden, null, { timeout: 2000 });
    const btns = await page.evaluate(() => ["#askYes", "#askAlt", "#askNo"].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.width)]; }));
    if (new Set(btns.map(b => b[0])).size !== 3) problems.push(`${tag} Pay: the three-button box isn't stacked (${JSON.stringify(btns)})`);
    await check("Pay three-button box", "8b-pay-ask", false);
    await page.click("#askNo");
    // type a cost, then tap a row straight away (the tap that leaves the box must still mark the row)
    await page.fill("#payCost", "60");
    await page.tap('[data-pay="p4"]');
    await page.waitForTimeout(300);
    const st = await page.evaluate(() => ({ pressed: document.querySelector('[data-pay="p4"]').getAttribute("aria-pressed"), cost: document.querySelector("#payCost").value }));
    if (st.pressed !== "true") problems.push(`${tag} Pay: a row tapped straight after typing a cost wasn't marked (cost box "${st.cost}")`);
    if (st.cost !== "60") problems.push(`${tag} Pay: the cost box shows "${st.cost}" after leaving it, expected "60"`);
    (await payCut()).forEach(w => problems.push(`${tag} Pay (cost 60): text cut off: ${w}`));
    await page.evaluate(() => window.scrollTo(0, 0));
    await check("Pay after a cost change", "8c-pay-cost");
  } catch (e) { problems.push(`${tag} Pay: ${e.message.split("\n")[0]}`); }
  // Live, clock running, then a change due
  await page.click('[data-tab="live"]');
  await page.click("#lvGo");
  await check("Live", "4-live");
  for (let k = 0; k < 5; k++) await page.click("#lvPlus");
  await page.waitForTimeout(600);
  await page.evaluate(() => window.scrollTo(0, 0));
  // "Change now" and its Done button are on screen without scrolling (in portrait)
  const done = await page.evaluate(() => { const b = document.querySelector("#lvDone"), c = document.querySelector("#lvNext");
    return b ? { done: Math.round(b.getBoundingClientRect().bottom), card: Math.round(c.getBoundingClientRect().top), h: innerHeight } : null; });
  if (!done) problems.push(`${tag} Live change now: no Done button`);
  else if (!vp.landscape && done.done > done.h) problems.push(`${tag} Live change now: Done ends at ${done.done} px, below the screen (${done.h} px): scroll needed`);
  else if (vp.landscape && done.card > done.h - 40) problems.push(`${tag} Live change now: the card starts at ${done.card} px, off the screen (${done.h} px)`);
  if (done) console.log(`${tag}: Change now card top ${done.card} px, Done bottom ${done.done} px, screen ${done.h} px`);
  await check("Live change now", "5-change-now", false);
  // Banner on the Match tab while the clock runs
  await page.click('[data-tab="match"]');
  await page.waitForTimeout(600);
  await page.evaluate(() => window.scrollTo(0, 0));
  await check("Match with banner", "6-banner", false);
  await page.click('[data-tab="pay"]');
  await page.waitForTimeout(600);
  await page.evaluate(() => window.scrollTo(0, 0));
  await check("Pay with banner", "9-pay-banner", false);
  // 150% text size: tabs and clock buttons wrap instead of overflowing
  await page.addStyleTag({ content: "body,button,select,input,textarea,.ghost,.btn,.tabs button,.lv-adj,.lv-go{font-size:24px !important}" });
  await page.click('[data-tab="live"]');
  await check("Live at 150% text", "7-live-150");
  await page.click('[data-tab="pay"]');
  (await payCut()).forEach(w => problems.push(`${tag} Pay at 150% text: text cut off: ${w}`));
  await check("Pay at 150% text", "10-pay-150");

  errors.forEach(e => problems.push(`${tag}: console error: ${e}`));
  [...new Set(outside)].forEach(u => problems.push(`${tag}: request to another website: ${u}`));
  console.log(`${tag}${vp.dark ? " (dark)" : ""}: checked Match, locked-screen test (idle, running, result), Squad, Restore box, Pay (marked, owing, three-button box, cost then tap), Live, Change now, banner (Match and Pay), 150% text (Live and Pay); service worker scope ${scope}`);
  await ctx.close();
}

if (PARTS.includes("layout")) server.close();

/* ---------- The update part: a temp copy of the app, edited while the test runs ---------- */
async function updatePart() {
  const UAPP = "rotation-fantasy", UPORT = PORT + 1, UBASE = `http://localhost:${UPORT}/${UAPP}/`;
  const src = process.env.APP_DIR ? resolve(process.env.APP_DIR) : repo;
  const tmp = await mkdtemp(join(tmpdir(), "rota-update-")), dir = join(tmp, UAPP);
  const t0 = Date.now(), errors = [], outside = [];
  let ctx = null, srv = null, failed = false;
  const say = msg => console.log(`update: ${msg}`);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  try {
    await mkdir(dir, { recursive: true });
    for (const f of ["index.html", "sw.js", "manifest.webmanifest"]) await cp(join(src, f), join(dir, f));
    for (const d of ["icons", "fonts"]) await cp(join(src, d), join(dir, d), { recursive: true });
    srv = makeServer(tmp, UPORT, [`/${UAPP}/`, `/${UAPP}/index.html`]);
    await srv.listen();
    // the copy's files
    const file = f => join(dir, f);
    const edit = async (f, re, to, what) => {
      const a = await readFile(file(f), "utf8"), b = a.replace(re, to);
      if (a === b) throw new Error(`couldn't edit the copy's ${f}: ${what}`);
      await writeFile(file(f), b);
    };
    const readVersion = async () => ((await readFile(file("index.html"), "utf8")).match(/const APP_VERSION = "([^"]+)"/) || [])[1];
    const setVersion = v => edit("index.html", /const APP_VERSION = "[^"]+"/, `const APP_VERSION = "${v}"`, "APP_VERSION");
    const swComment = n => edit("sw.js", /$/, `\n// update test: ${n}\n`, "a comment");
    const FILES = JSON.parse(((await readFile(file("sw.js"), "utf8")).match(/const FILES = (\[[\s\S]*?\]);/) || [, "[]"])[1]);

    ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA.iphone });
    await ctx.addInitScript(() => { try { sessionStorage.setItem("__loads", String(+(sessionStorage.getItem("__loads") || 0) + 1)); } catch {} });
    const page = await ctx.newPage();
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", e => errors.push(e.message));
    ctx.on("request", r => { if (!isLocal(r.url())) outside.push(r.url()); });

    // in-page checks (each is a plain function run by page.evaluate; a page that is reloading counts as "not yet")
    const poll = async (what, fn, ms, arg) => {
      const end = Date.now() + ms;
      for (;;) {
        try { if (await page.evaluate(fn, arg)) return; } catch {}
        if (Date.now() > end) throw new Error(`${what} (waited ${ms / 1000} s)`);
        await sleep(200);
      }
    };
    const updateBanner = () => { const b = document.querySelector("#banner"); return !!b && !b.hidden && b.classList.contains("update") && /New version ready/.test(b.textContent); };
    const anyUpdateBanner = () => { const b = document.querySelector("#banner"); return !!b && !b.hidden && b.classList.contains("update"); };
    const shows = v => (document.querySelector("#appVersion") || {}).textContent === "Version " + v;
    const reloadedShowing = v => window.__mark === undefined && (document.querySelector("#appVersion") || {}).textContent === "Version " + v;
    const loads = () => page.evaluate(() => +sessionStorage.getItem("__loads"));
    // before a Reload tap: mark this page, and note in sessionStorage when a new worker takes control
    const armReload = () => page.evaluate(() => { window.__mark = 1; sessionStorage.removeItem("__cc");
      navigator.serviceWorker.addEventListener("controllerchange", () => sessionStorage.setItem("__cc", "1")); });
    const newWorkerReloaded = () => window.__mark === undefined && sessionStorage.getItem("__cc") === "1";
    const cacheState = () => page.evaluate(async () => {
      const keys = (await caches.keys()).filter(k => k.startsWith("rota-")), reg = await navigator.serviceWorker.getRegistration();
      const out = { keys, waiting: !!(reg && reg.waiting), installing: !!(reg && reg.installing), entries: {}, manifest: null };
      for (const k of keys) out.entries[k] = (await (await caches.open(k)).keys()).length;
      const m = keys.length === 1 ? await (await caches.open(keys[0])).match("./manifest.webmanifest") : null;
      if (m) out.manifest = (await m.arrayBuffer()).byteLength;
      return out;
    });
    const tapBanner = async () => { await page.locator("#banner button").click({ timeout: 3000 }); };
    const steps = [];
    const step = async (name, fn) => {
      if (failed) return;
      const s = Date.now();
      try { await fn(); say(`${name}: ok (${((Date.now() - s) / 1000).toFixed(1)} s)`); steps.push(name); }
      catch (e) { failed = true; problems.push(`update ${name}: ${e.message.split("\n")[0]}`); say(`${name}: FAILED`); }
    };

    let V0 = null;
    await step("1 first open", async () => {
      await page.goto(UBASE, { waitUntil: "load" });
      try { await poll("", () => !!navigator.serviceWorker.controller, 5000); }
      catch { await page.reload({ waitUntil: "load" }); await poll("no service worker in control of the page", () => !!navigator.serviceWorker.controller, 5000); }
      V0 = await readVersion();
      if (!V0) throw new Error("no APP_VERSION in the copy's index.html");
      await poll(`#appVersion doesn't show ${V0}`, shows, 3000, V0);
    });
    await step("2 page update, one Reload tap", async () => {
      await setVersion("9999.1.1");
      await page.reload({ waitUntil: "load" });
      await poll("no update banner within 8 s of the reload", updateBanner, 8000);
      await armReload();
      await tapBanner();
      await poll("Reload didn't reload the page into 9999.1.1 within 8 s", reloadedShowing, 8000, "9999.1.1");
      await sleep(5000);
      if (await page.evaluate(anyUpdateBanner)) throw new Error("the update banner came back after the update (the worker's repeats at 1.5 s / 4 s)");
    });
    await step("3 no banner during a match", async () => {
      await page.click('[data-tab="match"]');
      await page.click("#generate");
      await poll("Make lineups didn't finish", () => { const g = document.querySelector("#generate"); return !g.disabled && g.textContent === "Make lineups" && !document.querySelector("#results").hidden; }, 10000);
      await page.click('[data-tab="live"]');
      await page.click("#lvGo");
      await setVersion("9999.1.2");
      await page.reload({ waitUntil: "load" });
      await poll("the worker didn't store 9999.1.2", async v => {
        for (const k of (await caches.keys()).filter(k => k.startsWith("rota-"))) { const r = await (await caches.open(k)).match("./index.html"); if (r && (await r.text()).includes(`"${v}"`)) return true; }
        return false; }, 8000, "9999.1.2");
      await sleep(3000);
      if (!(await page.evaluate(() => !document.querySelector("#tab-live").hidden))) throw new Error("the reload during the match didn't resume on Live");
      if (await page.evaluate(anyUpdateBanner)) throw new Error("update banner on Live during a match");
      await page.click('[data-tab="match"]'); await sleep(700);
      if (await page.evaluate(anyUpdateBanner)) throw new Error("update banner on Match during a match");
      await page.click('[data-tab="live"]');
      await page.evaluate(() => { window.__mark = 1; });
      await page.click("#lvReset"); await page.click("#askYes");
      await poll("no update banner within 2 s of Reset clock", updateBanner, 2000);
      if (!(await page.evaluate(() => window.__mark === 1))) throw new Error("the page reloaded by itself");
      if (!(await page.evaluate(shows, "9999.1.1"))) throw new Error("#appVersion isn't 9999.1.1 before the tap");
      await armReload();
      await tapBanner();
      await poll("Reload didn't reload the page into 9999.1.2 within 8 s", reloadedShowing, 8000, "9999.1.2");
    });
    await step("4 new worker, new cache", async () => {
      await writeFile(file("manifest.webmanifest"), (await readFile(file("manifest.webmanifest"), "utf8")) + "\n");
      const mLen = (await stat(file("manifest.webmanifest"))).size;
      await edit("sw.js", /const ASSETS_HASH = "[^"]*"/, 'const ASSETS_HASH = "test0002"', "ASSETS_HASH");
      await page.reload({ waitUntil: "load" });
      await poll("no update banner for the new worker within 10 s", updateBanner, 10000);
      await armReload();
      await tapBanner();
      await poll("one Reload tap didn't put the new worker in control and reload within 10 s", newWorkerReloaded, 10000);
      let cs = null; const end = Date.now() + 10000;
      while (Date.now() < end) { cs = await cacheState().catch(() => null);
        if (cs && JSON.stringify(cs.keys) === '["rota-test0002"]' && !cs.waiting && cs.manifest === mLen) break; await sleep(200); }
      if (!cs || JSON.stringify(cs.keys) !== '["rota-test0002"]') throw new Error(`caches are ${JSON.stringify(cs && cs.keys)}, expected only rota-test0002`);
      if (cs.waiting) throw new Error("a worker is still waiting after the tap");
      if (cs.manifest !== mLen) throw new Error(`the cached manifest has ${cs.manifest} bytes, the edited file ${mLen}`);
    });
    await step("4a new worker, same cache", async () => {
      await swComment("4a");
      await page.reload({ waitUntil: "load" });
      await poll("no update banner for the new worker within 10 s", updateBanner, 10000);
      await armReload();
      await tapBanner();
      await poll("one Reload tap didn't put the new worker in control and reload within 10 s", newWorkerReloaded, 10000);
      const cs = await cacheState();
      if (JSON.stringify(cs.keys) !== '["rota-test0002"]' || cs.entries["rota-test0002"] !== FILES.length || cs.waiting)
        throw new Error(`after the tap: caches ${JSON.stringify(cs.entries)}, waiting ${cs.waiting} (expected rota-test0002 with ${FILES.length} files, nothing waiting)`);
      await sleep(5000);
      if (await page.evaluate(anyUpdateBanner)) throw new Error("update banner 5 s after the new worker took over");
    });
    // the old worker's page check hangs (the server holds index.html); one Reload tap
    const hungTap = async (label, ms) => {
      await page.reload({ waitUntil: "load" });
      await poll("no update banner (waiting worker) within 10 s", updateBanner, 10000);
      srv.holdPage = true;
      await page.reload({ waitUntil: "load" });                   // the old worker answers from its cache; its check now hangs
      const heldBy = Date.now() + 5000;
      while (!srv.held.length && Date.now() < heldBy) await sleep(100);
      if (!srv.held.length) throw new Error("the old worker's page check never reached the server");
      await poll("no update banner after the hung reload", updateBanner, 5000);
      const n0 = await loads();
      await armReload();
      const s = Date.now();
      await tapBanner();
      await poll(`one Reload tap didn't give the new worker and a reload within ${ms / 1000} s`, newWorkerReloaded, ms);
      const took = (Date.now() - s) / 1000;
      await sleep(1000);
      const n1 = await loads();
      if (n1 !== n0 + 1) throw new Error(`${n1 - n0} reloads after one tap, expected exactly 1`);
      if (await page.evaluate(anyUpdateBanner)) throw new Error("the update banner is still shown after the tap");
      say(`${label}: new worker in control and the page reloaded ${took.toFixed(1)} s after the tap`);
      srv.release();
    };
    await step("5 hung check, one tap", async () => {
      await swComment("5");
      await hungTap("hung check", 5000);
    });
    await step("5a hung check, no dropChecks (the worker's limit alone)", async () => {
      srv.release();
      await setVersion("9999.1.3");
      await edit("index.html", /if\(c\) c\.postMessage\("dropChecks"\);/, "/* dropChecks removed by the update test */", "the dropChecks line");
      await page.reload({ waitUntil: "load" });
      await poll("no update banner for the page without dropChecks", updateBanner, 8000);
      await armReload();
      await tapBanner();
      await poll("the page without dropChecks didn't load", reloadedShowing, 8000, "9999.1.3");
      await swComment("5a");
      await hungTap("hung check without dropChecks", 14000);
    });
    await step("6 offline after the update", async () => {
      srv.release();
      const latest = await readVersion();
      await ctx.setOffline(true);
      await page.reload({ waitUntil: "load" });
      await page.click('[data-tab="match"]');
      await poll(`offline: #appVersion isn't ${latest}`, shows, 3000, latest);
      await page.click("#generate");
      await poll("offline: Make lineups didn't work", () => { const g = document.querySelector("#generate"); return !g.disabled && g.textContent === "Make lineups" && !document.querySelector("#results").hidden && !document.querySelector("#error").textContent; }, 10000);
      await ctx.setOffline(false);
    });
    await step("7 no console errors, no other websites", async () => {
      if (errors.length) throw new Error("console errors: " + errors.join(" | "));
      if (outside.length) throw new Error("requests to other websites: " + [...new Set(outside)].join(", "));
    });
    say(`${failed ? "FAILED" : "all steps passed"} in ${((Date.now() - t0) / 1000).toFixed(0)} s${process.env.APP_DIR ? ` (APP_DIR=${src})` : ""}`);
  } catch (e) {
    problems.push(`update: crashed: ${e.stack || e}`);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    if (srv) srv.close();
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
if (PARTS.includes("update")) await updatePart();

await browser.close();
if (problems.length) {
  console.error(`\nOFFENDERS (${problems.length}):\n- ` + problems.join("\n- "));
  process.exit(1);
}
console.log(`\nNo offenders. Screenshots in ${SHOTS}`);
