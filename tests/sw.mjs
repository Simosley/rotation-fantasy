// Rotation board – service-worker check. Runs sw.js in Node's vm with fake caches, fetch, clients and timers.
// Usage: node tests/sw.mjs           (part of `npm test`)
//        SW=<path> node tests/sw.mjs  (check another copy of sw.js, e.g. a deliberate break)
// Exit code 0 = all checks hold, 1 = something broke (details printed).

import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(process.env.SW || join(here, "..", "sw.js"), "utf8");
const FILES = JSON.parse((SRC.match(/const FILES = (\[[\s\S]*?\]);/) || [, "[]"])[1]);
const HASH = (SRC.match(/const ASSETS_HASH = "([^"]*)"/) || [])[1];
const CACHE = "rota-" + HASH;
const LOC = new URL("https://simosley.github.io/rotation-fantasy/sw.js");
const ROOT = new URL("./", LOC).href;
const OLD = "<!doctype html><p>old page</p>", NEW = "<!doctype html><p>new page</p>";

const failures = [], rows = [];
const fail = (name, msg) => failures.push(`${name}: ${msg}`);
const check = (name, ok, msg) => { if (!ok) fail(name, msg); };
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const abs = u => new URL(u, LOC).href;
const abortError = () => new DOMException("The operation was aborted.", "AbortError");

// a promise whose state can be read
function watch(p) { const s = { done: false, value: undefined, error: undefined }; p.then(v => { s.done = true; s.value = v; }, e => { s.done = true; s.error = e; }); return s; }

/* One fresh worker in its own vm context, with fakes the test controls. */
function worker() {
  const env = { now: 0, timers: [], nextId: 1, requests: [], puts: [], messages: [], skipped: 0, claimed: 0, listeners: {},
    net: () => new Promise(() => {}) };
  const setTimeoutF = (fn, ms = 0, ...a) => { const id = env.nextId++; env.timers.push({ id, at: env.now + Math.max(0, +ms || 0), fn: () => fn(...a) }); return id; };
  const clearTimeoutF = id => { env.timers = env.timers.filter(t => t.id !== id); };
  env.advance = async ms => {
    const end = env.now + ms;
    for (;;) {
      const due = env.timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      env.now = due.at; env.timers = env.timers.filter(t => t !== due);
      due.fn(); await flush();
    }
    env.now = end; await flush();
  };
  class SWRequest extends Request {                                  // Node's Request refuses relative addresses
    constructor(input, init) { super(typeof input === "string" ? abs(input) : input, init); }
  }
  // fake Cache: keyed by absolute URL; put reads the body before replacing; match returns a new Response each time
  class FakeCache {
    constructor(name) { this.name = name; this.map = new Map(); }
    async match(req, o = {}) {
      const want = new URL(typeof req === "string" ? abs(req) : req.url);
      if (o.ignoreSearch) want.search = "";
      for (const [k, v] of this.map) {
        const u = new URL(k); if (o.ignoreSearch) u.search = "";
        if (u.href === want.href) return new Response(v.body.slice(0), { status: v.status, headers: v.headers });
      }
      return undefined;
    }
    async put(req, res) {
      const url = typeof req === "string" ? abs(req) : req.url;
      const body = await res.arrayBuffer();                            // rejects if the body fails: nothing replaced
      this.map.set(url, { body, status: res.status, headers: [...res.headers] });
      env.puts.push({ cache: this.name, url, text: Buffer.from(body).toString() });
    }
    async addAll(reqs) {
      const got = [];
      for (const r of reqs) { const res = await sb.fetch(r); if (!res.ok) throw new TypeError("bad response " + r.url); got.push([r, res]); }
      for (const [r, res] of got) await this.put(r, res);
    }
    seed(url, text, status = 200) { this.map.set(abs(url), { body: new TextEncoder().encode(text).buffer, status, headers: [["content-type", "text/html"]] }); }
    text(url) { const v = this.map.get(abs(url)); return v ? Buffer.from(v.body).toString() : null; }
  }
  const stores = new Map();
  const caches = {
    open: async name => { if (!stores.has(name)) stores.set(name, new FakeCache(name)); return stores.get(name); },
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
    match: async (req, o) => { for (const c of stores.values()) { const r = await c.match(req, o); if (r) return r; } return undefined; },
  };
  env.stores = stores;
  env.seed = (name, url, text) => { if (!stores.has(name)) stores.set(name, new FakeCache(name)); stores.get(name).seed(url, text); };
  const client = id => ({ id, type: "window", msgs: [], postMessage(m) { this.msgs.push(m); } });
  env.windows = [client("open-window")];
  env.loading = client("loading-page");
  const clients = {
    matchAll: async o => (o && o.type === "window" ? env.windows.slice() : env.windows.slice()),
    get: async id => (id === env.loading.id ? env.loading : env.windows.find(c => c.id === id)),
    claim: async () => { env.claimed++; },
  };
  const sb = {
    console, URL, Response, Headers, AbortController, DOMException, TextEncoder, ReadableStream,
    Request: SWRequest, caches, clients, location: LOC,
    setTimeout: setTimeoutF, clearTimeout: clearTimeoutF,
    skipWaiting: async () => { env.skipped++; },
    addEventListener: (type, fn) => { (env.listeners[type] ||= []).push(fn); },
    fetch: (input, init = {}) => {
      const url = typeof input === "string" ? abs(input) : input.url;
      const r = { url, cache: init.cache ?? (typeof input === "string" ? undefined : input.cache), signal: init.signal || null };
      env.requests.push(r);
      return Promise.resolve().then(() => env.net(r));
    },
  };
  sb.self = sb;
  vm.createContext(sb);
  vm.runInContext(SRC, sb, { filename: "sw.js" });
  env.fire = (type, ev) => (env.listeners[type] || []).forEach(f => f(ev));
  env.extendable = () => { const e = { waits: [], waitUntil(p) { e.waits.push(p); } }; return e; };
  env.message = data => env.fire("message", { data });
  env.fetchEvent = (url, { method = "GET", resultingClientId } = {}) => {
    const e = { request: new SWRequest(url, { method }), resultingClientId, waits: [], responded: null,
      waitUntil(p) { e.waits.push(watch(Promise.resolve(p))); }, respondWith(p) { e.responded = watch(Promise.resolve(p)); } };
    env.fire("fetch", e);
    return e;
  };
  env.sent = () => [env.loading, ...env.windows].reduce((a, c) => a + c.msgs.length, 0);
  return env;
}

// answers for the fake network
const ok = (text, status = 200) => () => new Response(text, { status, headers: { "content-type": "text/html; charset=utf-8" } });
const hang = r => new Promise((_, bad) => { if (r.signal) r.signal.addEventListener("abort", () => bad(abortError())); });
function hungBody(errorOnAbort, holder = {}) {        // headers now, body never ends (or errors on abort)
  return r => {
    const body = new ReadableStream({ start(c) {
      holder.ctl = c;
      c.enqueue(new TextEncoder().encode("<!doctype html><p>new "));
      if (errorOnAbort && r.signal) r.signal.addEventListener("abort", () => { try { c.error(abortError()); } catch {} });
    } });
    return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
  };
}

async function scenario(name, fn) {
  try { await fn(name); } catch (e) { fail(name, "crashed: " + (e.stack || e)); }
  rows.push({ scenario: name });
}
// a worker with the page stored, as after the first visit
function stored() { const w = worker(); w.seed(CACHE, "./index.html", OLD); w.seed(CACHE, "./", OLD); return w; }
const pageText = async e => { if (!e.responded) return null; await flush(); const r = e.responded.value; return r ? await r.text() : null; };

check("sw.js", FILES.length === 11 && HASH, `could not read FILES (${FILES.length}) or ASSETS_HASH (${HASH}) from sw.js`);

// 1. install stores exactly FILES, each fetched with cache:"reload", in rota-<ASSETS_HASH>
await scenario("1 install", async name => {
  const w = worker(); w.net = r => new Response("file " + r.url);
  const e = w.extendable(); w.fire("install", e);
  check(name, e.waits.length === 1, "install doesn't use waitUntil");
  await Promise.all(e.waits); await flush();
  const want = FILES.map(abs).sort();
  check(name, JSON.stringify(w.requests.map(r => r.url).sort()) === JSON.stringify(want), `fetched ${w.requests.map(r => r.url).join(", ")}`);
  check(name, w.requests.every(r => r.cache === "reload"), `not every file is fetched with cache:"reload": ${w.requests.map(r => r.cache).join(", ")}`);
  check(name, JSON.stringify([...w.stores.keys()]) === JSON.stringify([CACHE]), `caches after install: ${[...w.stores.keys()].join(", ")}`);
  const c = w.stores.get(CACHE);
  check(name, c && JSON.stringify([...c.map.keys()].sort()) === JSON.stringify(want), "the cache doesn't hold exactly FILES");
});

// 2. activate deletes other rota- caches only, then claims the clients
await scenario("2 activate", async name => {
  const w = worker();
  for (const n of ["rota-0ld0ld00", CACHE, "other-site-v1", "workbox-precache", "rota"]) w.seed(n, "./x", "x");
  const e = w.extendable(); w.fire("activate", e);
  await Promise.all(e.waits); await flush();
  const left = [...w.stores.keys()].sort();
  check(name, JSON.stringify(left) === JSON.stringify([CACHE, "other-site-v1", "rota", "workbox-precache"].sort()), `caches left: ${left.join(", ")}`);
  check(name, w.claimed === 1, "clients.claim() not called");
});

// 3. messages
await scenario("3 messages", async name => {
  const w = worker();
  w.message("dropChecks"); w.message("hello"); w.message({ type: "skipWaiting" }); w.message(null);
  await flush();
  check(name, w.skipped === 0, "a message other than \"skipWaiting\" called skipWaiting()");
  w.message("skipWaiting"); await flush();
  check(name, w.skipped === 1, "\"skipWaiting\" didn't call skipWaiting()");
});

// 4. not ours: POST, and GET to another origin
await scenario("4 not handled", async name => {
  const w = stored(); w.net = ok(NEW);
  const a = w.fetchEvent(ROOT, { method: "POST" }), b = w.fetchEvent("https://fonts.example.com/x.woff2");
  await flush();
  check(name, !a.responded && !b.responded, "respondWith called for a POST or another origin");
  check(name, w.requests.length === 0, "the worker fetched something for a request it should leave alone");
});

// 5. page, stored copy, same text: stored copy first, no-cache check, no message, no timer left
await scenario("5 page same text", async name => {
  const w = stored(); let answer; w.net = () => new Promise(r => { answer = r; });
  const e = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
  await flush();
  check(name, e.responded && e.responded.done, "the stored copy wasn't returned before the network answered");
  check(name, (await pageText(e)) === OLD, "the page returned isn't the stored copy");
  check(name, w.requests.length === 1 && w.requests[0].url === abs("./index.html") && w.requests[0].cache === "no-cache",
    `network asked ${JSON.stringify(w.requests.map(r => [r.url, r.cache]))}, expected index.html with cache:"no-cache"`);
  answer(new Response(OLD, { status: 200 })); await flush();
  check(name, e.waits.length === 1 && e.waits[0].done, "the waitUntil promise didn't settle after the check");
  await w.advance(6000);
  check(name, w.sent() === 0, "a message was sent although the page didn't change");
  check(name, w.timers.length === 0, `timers left after a quick check: ${w.timers.length} (the time limit isn't cleared)`);
});

// 6. page, stored copy, newer text: stored, one message per client, also after 1.5 s and 4 s
await scenario("6 page newer text", async name => {
  const w = stored(); w.net = ok(NEW);
  w.windows.push(w.loading);                                  // the loading page also shows up as a window later
  const e = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
  await flush();
  check(name, (await pageText(e)) === OLD, "the stored copy wasn't returned");
  await flush();
  const c = w.stores.get(CACHE);
  check(name, c.text("./index.html") === NEW && c.text("./") === NEW, "./ and ./index.html don't hold the new page");
  await w.advance(1500); await w.advance(2500); await w.advance(2000);
  for (const cl of [w.loading, w.windows[0]]) {
    check(name, cl.msgs.length === 1, `${cl.id} got ${cl.msgs.length} messages, expected 1`);
    const m = cl.msgs[0] || {};
    check(name, m.type === "update-ready" && typeof m.storedAt === "number", `${cl.id} got ${JSON.stringify(m)}`);
  }
});

// 7. which addresses are the page
await scenario("7 which address is the page", async name => {
  for (const [path, page] of [["/rotation-fantasy/?source=pwa", true], ["/rotation-fantasy/index.html", true], ["/rotation-fantasy/", true],
    ["/rotation-fantasy/fonts/OFL.txt", false], ["/other-app/", false]]) {
    const w = stored(); w.net = r => new Response(r.url.endsWith("index.html") ? OLD : "other file " + r.url);
    const e = w.fetchEvent("https://simosley.github.io" + path);
    const txt = await pageText(e); await flush();
    if (page) check(name, txt === OLD && w.requests.length === 1 && w.requests[0].url === abs("./index.html"), `${path} isn't answered as the page`);
    else check(name, txt === "other file https://simosley.github.io" + path, `${path} is answered as "${(txt || "").slice(0, 30)}", not as itself`);
  }
});

// 8. page, stored copy, network rejects / answers 404
await scenario("8 page check fails", async name => {
  for (const [what, net] of [["rejects", () => Promise.reject(new TypeError("offline"))], ["404", ok("Not found", 404)]]) {
    const w = stored(); w.net = net;
    const e = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
    check(name, (await pageText(e)) === OLD, `network ${what}: the stored copy wasn't returned`);
    await w.advance(5000);
    check(name, e.waits.length === 1 && e.waits[0].done && !e.waits[0].error, `network ${what}: the waitUntil promise didn't resolve`);
    check(name, w.puts.length === 0 && w.sent() === 0, `network ${what}: something was stored (${w.puts.length}) or sent (${w.sent()})`);
  }
});

// 9. page, stored copy, network never answers: the event ends at PAGE_CHECK_MS (10 s)
await scenario("9 hung network", async name => {
  const w = stored(); w.net = hang;
  const e = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
  check(name, (await pageText(e)) === OLD, "the stored copy wasn't returned");
  await w.advance(9900);
  check(name, e.waits.length === 1 && !e.waits[0].done, "the waitUntil promise ended before 10 s");
  await w.advance(100);
  check(name, e.waits.length === 1 && e.waits[0].done, "the waitUntil promise is still pending at 10 s");
  check(name, w.requests[0] && w.requests[0].signal && w.requests[0].signal.aborted, "the fetch's signal wasn't aborted");
  await w.advance(60000);
  check(name, w.puts.length === 0 && w.sent() === 0, "something was stored or sent after the limit");
});

// 10. headers answered, body hangs: (a) body errors on abort, (b) body ignores the abort (finished later by the test)
await scenario("10 hung body", async name => {
  for (const errorOnAbort of [true, false]) {
    const tag = errorOnAbort ? "(a) body errors on abort" : "(b) body ignores the abort";
    const holder = {}, w = stored(); w.net = hungBody(errorOnAbort, holder);
    const e = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
    check(name, (await pageText(e)) === OLD, `${tag}: the stored copy wasn't returned`);
    await w.advance(9900);
    check(name, e.waits.length === 1 && !e.waits[0].done, `${tag}: the event ended before 10 s`);
    await w.advance(100);
    check(name, e.waits.length === 1 && e.waits[0].done, `${tag}: the event is still alive at 10 s`);
    if (!errorOnAbort) { try { holder.ctl.enqueue(new TextEncoder().encode("page</p>")); holder.ctl.close(); } catch {} }
    await w.advance(10000);
    check(name, w.puts.length === 0 && w.sent() === 0, `${tag}: stored (${w.puts.length}) or sent (${w.sent()}) after the limit`);
  }
});

// 11. "dropChecks" during a hung check ends it at once
await scenario("11 dropChecks", async name => {
  const w = stored(); w.net = hang;
  const e = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
  await pageText(e);
  await w.advance(2000);
  check(name, e.waits.length === 1 && !e.waits[0].done, "the check ended by itself");
  w.message("dropChecks"); await flush();
  check(name, e.waits[0].done, "\"dropChecks\" didn't end the waitUntil promise at once");
  check(name, w.requests[0].signal && w.requests[0].signal.aborted, "\"dropChecks\" didn't abort the fetch");
  await w.advance(20000);
  check(name, w.puts.length === 0 && w.sent() === 0, "something was stored or sent after \"dropChecks\"");
  check(name, w.timers.length === 0, "the time limit's timer is left after \"dropChecks\"");
});

// 11b. two hung checks at once (two page loads on one bar, review 02-02 G1): one "dropChecks" ends both
await scenario("11b dropChecks, two checks", async name => {
  const w = stored(); w.net = hang;
  const e1 = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
  await pageText(e1);
  await w.advance(1000);
  const e2 = w.fetchEvent(ROOT);
  await pageText(e2);
  await w.advance(1000);
  check(name, w.requests.length === 2 && !e1.waits[0].done && !e2.waits[0].done, "the two checks didn't both run");
  w.message("dropChecks"); await flush();
  check(name, e1.waits[0].done && e2.waits[0].done, `"dropChecks" didn't end both checks at once (first ${e1.waits[0].done}, second ${e2.waits[0].done})`);
  check(name, w.requests.every(r => r.signal && r.signal.aborted), "\"dropChecks\" didn't abort both fetches");
  check(name, w.timers.length === 0, `timers left after "dropChecks": ${w.timers.length}`);
});

// 12. page, nothing stored, network answers after 30 s: that page, no limit; "dropChecks" doesn't touch it
await scenario("12 first open, slow", async name => {
  const w = worker();
  w.net = r => new Promise(res => { setTimeoutForNet(w, () => res(new Response(NEW, { status: 200 })), 30000); });
  const e = w.fetchEvent(ROOT, { resultingClientId: "loading-page" });
  await flush();
  check(name, w.requests.length === 1, "the first open didn't ask the network");
  await w.advance(15000);
  w.message("dropChecks"); await flush();
  check(name, !(w.requests[0] && w.requests[0].signal && w.requests[0].signal.aborted), "\"dropChecks\" aborted the first-open fetch");
  check(name, e.responded && !e.responded.done, "the first open answered before the network");
  await w.advance(15000);
  check(name, (await pageText(e)) === NEW, "the first open didn't return the page from the network after 30 s");
  await flush();
  const c = w.stores.get(CACHE);
  check(name, c && c.text("./index.html") === NEW && c.text("./") === NEW, "the first-open page wasn't stored");
});
function setTimeoutForNet(w, fn, ms) { const id = w.nextId++; w.timers.push({ id, at: w.now + ms, fn }); }

// 13. page, nothing stored, offline
await scenario("13 first open, offline", async name => {
  const w = worker(); w.net = () => Promise.reject(new TypeError("offline"));
  const e = w.fetchEvent(ROOT);
  await flush();
  const r = e.responded && e.responded.value;
  check(name, r && r.status === 503, `status ${r && r.status}, expected 503`);
  check(name, r && r.headers.get("content-type") === "text/plain; charset=utf-8", `content-type ${r && r.headers.get("content-type")}`);
  check(name, r && (await r.text()).includes("Open it once with signal"), "the offline text is missing");
});

// 14. other file, stored: from the cache, no network, also with ?v=2
await scenario("14 stored file", async name => {
  for (const q of ["", "?v=2"]) {
    const w = stored(); w.seed(CACHE, "./fonts/onest-latin.woff2", "FONT"); w.net = ok("NETWORK");
    const e = w.fetchEvent(abs("./fonts/onest-latin.woff2") + q);
    check(name, (await pageText(e)) === "FONT", `stored file${q}: not from the cache`);
    await flush();
    check(name, w.requests.length === 0, `stored file${q}: the network was asked`);
  }
});

// 15. other file, not stored: fetched, stored only if ok
await scenario("15 file not stored", async name => {
  for (const [status, keep] of [[200, true], [404, false], [500, false]]) {
    const w = stored(); w.net = ok("BODY " + status, status);
    const url = abs("./icons/new.png");
    const e = w.fetchEvent(url);
    check(name, (await pageText(e)) === "BODY " + status, `${status}: the network answer wasn't returned`);
    await flush(); await flush();                                     // that put isn't awaited by the worker
    const has = w.stores.get(CACHE).text(url) !== null;
    check(name, has === keep, `${status}: ${has ? "stored" : "not stored"}, expected ${keep ? "stored" : "not stored"}`);
  }
});

console.table(rows);
if (failures.length) {
  console.error(`\nsw.js FAILED (${failures.length}):\n- ` + failures.join("\n- "));
  process.exit(1);
}
console.log("\nAll service-worker checks passed.");
