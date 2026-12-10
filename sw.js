/* Rotation board - service worker: keeps the app working with no signal.
   The page (index.html): stored copy first, checked for a newer version in the background
   ("New version ready" banner in the page). Everything else: stored copy first.
   When any cached file other than index.html changes, or a file is added to FILES,
   `npm test` prints the new ASSETS_HASH to put here. Never reload the page from here.
   Tests: tests/sw.mjs (fake caches, fetch, clients and timers in Node's vm). */
const ASSETS_HASH = "a91e813e";            // first 8 hex of sha1 over every cached file except index.html; the test enforces it
const CACHE = "rota-" + ASSETS_HASH;
const FILES = ["./", "./index.html", "./manifest.webmanifest",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png", "./icons/apple-touch-icon.png",
  "./fonts/onest-latin.woff2", "./fonts/onest-cyrillic.woff2", "./fonts/unbounded-latin.woff2", "./fonts/unbounded-cyrillic.woff2"];
// a background page check gives up after this; the page's update fallback (UPDATE_FALLBACK_MS in index.html) must be longer.
// A new worker can't finish activating while a fetch event of the old one is still alive, so a check on one bar of
// signal must not hang for minutes. Accepted limit: under about 31 kbit/s a changed index.html can't arrive in 10 s.
const PAGE_CHECK_MS = 10000;
const checks = new Set();                  // background page checks still running; "dropChecks" ends them all

self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c =>
  c.addAll(FILES.map(u => new Request(u, {cache:"reload"}))))));      // bypass GitHub's 10-min HTTP cache
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith("rota-") && k !== CACHE).map(k => caches.delete(k))))   // never touch other sites' caches on simosley.github.io
  .then(() => self.clients.claim())));
// "skipWaiting": the page's Reload tap activates a waiting worker. "dropChecks": sent to the controlling (old) worker
// first, so its running page checks end now and don't hold up the new worker's activation. Anything else: ignored.
self.addEventListener("message", e => {
  if(e.data === "skipWaiting") self.skipWaiting();
  else if(e.data === "dropChecks") [...checks].forEach(c => c.end());
});

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if(req.method !== "GET" || url.origin !== location.origin) return;
  // only the app's own address is the app: other files opened in the address bar (fonts/OFL.txt) stay themselves
  const root = new URL("./", location).pathname;
  const isPage = url.pathname === root || url.pathname === root + "index.html";
  if(isPage) return e.respondWith(pageSWR(e));
  e.respondWith(caches.open(CACHE).then(c => c.match(req, {ignoreSearch:true}).then(hit => hit || fetch(req).then(res => {
    if(res.ok) c.put(req, res.clone()); return res; }))));
});

async function pageSWR(e){
  const cache = await caches.open(CACHE);
  const cached = await cache.match("./index.html");
  // read the stored copy now: once `cached` is handed to the page its body is used and can't be cloned
  const oldText = cached ? cached.clone().text().catch(() => null) : Promise.resolve(null);
  // First open (nothing stored): no time limit and not in `checks`, on purpose. The page can't open without
  // the network anyway, and there is no stored copy to hand over instead.
  if(!cached){
    return (await pageCheck(e, cache, oldText, null)) || new Response("Offline, and the app isn't stored on this phone yet. Open it once with signal.",
      {status:503, headers:{"Content-Type":"text/plain; charset=utf-8"}});
  }
  // Stored copy: hand it over now, check in the background. The promise given to waitUntil settles within
  // PAGE_CHECK_MS whatever the platform does with the abort (some engines don't end a body read on abort).
  let timer = null, done;
  const limit = new Promise(r => { done = r; });
  const ck = {ctl: new AbortController(), expired: false, end(){
    if(ck.expired) return;
    ck.expired = true; clearTimeout(timer); checks.delete(ck);
    try{ ck.ctl.abort(); }catch(err){}
    done();
  }};
  checks.add(ck);
  timer = setTimeout(ck.end, PAGE_CHECK_MS);
  const update = pageCheck(e, cache, oldText, ck).finally(() => { clearTimeout(timer); checks.delete(ck); });
  e.waitUntil(Promise.race([update, limit]));
  return cached;
}

// Fetch index.html; store it and tell the page if it changed. With a check object `ck`: nothing is stored or
// sent once the check has expired (time limit or "dropChecks"), even if the body arrives later.
function pageCheck(e, cache, oldText, ck){
  return fetch("./index.html", ck ? {cache:"no-cache", signal: ck.ctl.signal} : {cache:"no-cache"}).then(async res => {
    if(!res.ok) return null;
    const text = await res.clone().text();
    const old = await oldText;
    if(ck && ck.expired) return null;
    await cache.put("./index.html", res.clone()); await cache.put("./", res.clone());
    if(old !== null && old !== text) notifyUpdate(e, Date.now());     // not awaited: a long-running fetch event would hold up a new worker's activation
    return res;
  }).catch(() => null);
}

// Tell the page a newer version is stored. On a fast network the check finishes before the page that is
// loading has become a client, so: send to the page being loaded (its messages wait until it's ready),
// and send to every open window now and again after 1.5 s and 4 s. The page treats repeats as one, and ignores
// the message if it started loading after the new copy was stored (it already is that version).
function notifyUpdate(e, storedAt){
  const sent = new Set(), msg = {type:"update-ready", storedAt};
  const send = list => (list || []).forEach(c => { if(c && !sent.has(c.id)){ sent.add(c.id); c.postMessage(msg); } });
  const toWindows = () => self.clients.matchAll({type:"window"}).then(send).catch(() => {});
  if(e.resultingClientId){
    Promise.race([self.clients.get(e.resultingClientId), new Promise(r => setTimeout(() => r(null), 5000))])
      .then(c => send([c])).catch(() => {});
  }
  toWindows(); setTimeout(toWindows, 1500); setTimeout(toWindows, 4000);
}
