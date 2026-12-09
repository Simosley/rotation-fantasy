// Rotation board – phone layout check in real (headless) Chrome. Not part of `npm test`.
// First time:  npm i --no-save playwright-core
// Run:         npm run check:phone      (CHROME_PATH=... to use another Chrome)
// Serves the repository's parent folder, so the app lives at http://localhost:8099/rotation-fantasy/
// like on GitHub Pages. At 320 × 568 (small iPhone), 320, 375 and 412 px wide, 375 px in dark mode and
// 568 × 320 landscape, on Match (lineups made), Squad and Live (clock running) it checks: no sideways
// scrolling, every button/select/input/summary at least 44 × 44 px, inputs at 16 px or more, the Done
// button of "Change now" on screen without scrolling (portrait), no console errors, the service worker's
// scope, and that nothing is loaded from another website. Screenshots go to tests/screens/.

import { createServer } from "node:http";
import { readFile, mkdir, stat } from "node:fs/promises";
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
// a small static server (no caching), like GitHub Pages: folder URLs need a trailing slash and serve index.html
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, BASE);
    let file = resolve(parent, "." + decodeURIComponent(url.pathname));
    if (file !== parent && !file.startsWith(parent + sep)) { res.writeHead(403).end(); return; }
    let st = await stat(file).catch(() => null);
    if (st && st.isDirectory()) {
      if (!url.pathname.endsWith("/")) { res.writeHead(301, { Location: url.pathname + "/" }).end(); return; }
      file = join(file, "index.html"); st = await stat(file).catch(() => null);
    }
    if (!st) { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); return; }
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (e) { res.writeHead(500).end(String(e)); }
});
await new Promise((ok, bad) => server.once("error", bad).listen(PORT, "127.0.0.1", ok));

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

for (const vp of VIEWPORTS) {
  const tag = vp.tag;
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: vp.ua,
    colorScheme: vp.dark ? "dark" : "light" });
  const page = await ctx.newPage();
  const errors = [], outside = [];
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", e => errors.push(e.message));
  ctx.on("request", r => { const h = new URL(r.url()).hostname; if (!["localhost", "127.0.0.1"].includes(h)) outside.push(r.url()); });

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
  // Squad
  await page.click('[data-tab="squad"]');
  await check("Squad", "2-squad");
  // Restore box
  await page.click("#restore");
  await page.fill("#tbText", "hello");
  await check("Restore box", "3-restore", false);
  await page.click("#tbCancel");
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
  // 150% text size: tabs and clock buttons wrap instead of overflowing
  await page.addStyleTag({ content: "body,button,select,input,textarea,.ghost,.btn,.tabs button,.lv-adj,.lv-go{font-size:24px !important}" });
  await page.click('[data-tab="live"]');
  await check("Live at 150% text", "7-live-150");

  errors.forEach(e => problems.push(`${tag}: console error: ${e}`));
  [...new Set(outside)].forEach(u => problems.push(`${tag}: request to another website: ${u}`));
  console.log(`${tag}${vp.dark ? " (dark)" : ""}: checked Match, Squad, Restore box, Live, Change now, banner, 150% text; service worker scope ${scope}`);
  await ctx.close();
}

await browser.close();
server.close();
if (problems.length) {
  console.error(`\nOFFENDERS (${problems.length}):\n- ` + problems.join("\n- "));
  process.exit(1);
}
console.log(`\nNo offenders. Screenshots in ${SHOTS}`);
