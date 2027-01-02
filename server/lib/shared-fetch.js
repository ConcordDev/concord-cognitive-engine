// server/lib/shared-fetch.js
//
// One download for everyone. Most apps that show public data used to fetch it again for every
// click: ten people opening an app cost ten requests to the same page. This sits in front of
// `fetch` for the public sites listed below. The first request goes out, anyone who asks while
// it is on its way shares it, and anyone who asks within the site's freshness time gets that
// same answer from memory.
//
// Only what is safe to share is shared:
//   - sites on the list, and only plain reads (GET, or a search one of them takes as a POST);
//   - never a request that carries a sign-in, cookie or key in its headers;
//   - `cache: "no-store"` always goes to the network, and so does the feed cache
//     (lib/feed-cache.js), which keeps its own clock and must not be handed an older copy.
// Everything else (payments, people's connected accounts, AI models, addresses a user typed in)
// passes straight through, untouched.
//
// Kept in memory only, so nobody's search text is written to disk. An answer older than its
// freshness time is never served: if the site is down, the caller sees that failure.

import { AsyncLocalStorage } from "node:async_hooks";
import { askCollector } from "./feed-collector-client.js";

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** How long one answer from each site may be shared. */
export const SHARED_HOSTS = {
  // Moving things
  "api.wheretheiss.at": 5 * SEC, "api.open-notify.org": 10 * SEC, "opensky-network.org": 15 * SEC,
  "min-api.cryptocompare.com": 30 * SEC,
  // A new one each time. Long enough to absorb a burst of clicks, short enough that "another" works.
  "dog.ceo": 2 * SEC, "catfact.ninja": 2 * SEC, "api.quotable.io": 2 * SEC, "zenquotes.io": 2 * SEC, "opentdb.com": 5 * SEC,
  "api.thedogapi.com": 2 * SEC,
  // Alerts and news
  "earthquake.usgs.gov": MIN, "api.weather.gov": 2 * MIN, "api.tidesandcurrents.noaa.gov": 5 * MIN,
  "tfr.faa.gov": 5 * MIN, "inciweb.wildfire.gov": 10 * MIN, "services3.arcgis.com": 10 * MIN,
  "api.carbonintensity.org.uk": 5 * MIN, "cve.circl.lu": 10 * MIN, "www.thesportsdb.com": 5 * MIN,
  "api.spaceflightnewsapi.net": 10 * MIN, "ll.thespacedevs.com": 15 * MIN, "api.spacexdata.com": HOUR,
  "rss.applemarketing.com": 30 * MIN, "boardgamegeek.com": 30 * MIN, "api.github.com": 5 * MIN,
  "www.saferproducts.gov": HOUR, "www.courtlistener.com": 30 * MIN, "itunes.apple.com": 30 * MIN,
  // Papers, books and reference
  "export.arxiv.org": HOUR, "eutils.ncbi.nlm.nih.gov": HOUR, "api.crossref.org": HOUR, "api.openalex.org": HOUR,
  "openlibrary.org": HOUR, "en.wikipedia.org": HOUR, "api.wikimedia.org": HOUR, "api.nasa.gov": HOUR,
  "wsearch.nlm.nih.gov": 6 * HOUR, "api.fda.gov": 6 * HOUR, "npiregistry.cms.hhs.gov": 6 * HOUR,
  "api.usaspending.gov": 6 * HOUR, "api.openbrewerydb.org": 6 * HOUR, "world.openbeautyfacts.org": 6 * HOUR,
  "pubchem.ncbi.nlm.nih.gov": DAY, "api.worldbank.org": DAY, "restcountries.com": DAY, "api.nal.usda.gov": DAY,
  "api.gbif.org": DAY, "collectionapi.metmuseum.org": DAY, "openaccess-api.clevelandart.org": DAY, "api.artic.edu": 6 * HOUR,
  "data.cdc.gov": DAY, "api.nhtsa.gov": DAY, "api.census.gov": DAY, "date.nager.at": DAY, "poetrydb.org": DAY,
  "projects.propublica.org": DAY, "api.datamuse.com": DAY, "api.dictionaryapi.dev": DAY, "wger.de": DAY, "soa.smext.faa.gov": DAY,
};

/** Sites whose read-only search is a POST. The question is part of what is shared under. */
const POST_IS_A_READ = new Set(["api.usaspending.gov", "api.nal.usda.gov"]);

const MAX_ENTRIES = 2000;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 25 * SEC;
/** After "slow down" or a server error, wait this long before asking that address again. */
const REST_MS = 15 * SEC;
const REST_MAX_MS = 10 * MIN;
/** Headers that make an answer personal. */
const PERSONAL = /^(authorization|cookie|proxy-authorization|range|if-.*|x-.*(key|token|auth|user).*|api-?key|.*token.*)$/i;

/** @type {Map<string, {at:number, until:number, status:number, headers:[string,string][], body:Uint8Array, url:string}>} */
const _store = new Map();
/** @type {Map<string, Promise<object>>} */
const _inflight = new Map();
let _bytes = 0;
let _now = () => Date.now();
const _st = { shared: 0, joined: 0, fetched: 0, failed: 0 };
const _direct = new AsyncLocalStorage();

/**
 * Run `fn` so that its requests always go to the network. What they bring back is still kept for others.
 * `want.ttlMs` says how old a copy from the feed collector may be; `want.ageMs` says how old it was.
 */
export function withDirectFetch(fn, want = {}) { return _direct.run(want, fn); }
/** The `want` of the withDirectFetch this runs in, if any. */
export function directFetchWant() { return _direct.getStore() || null; }

/** The feed collector's copy, or null: see lib/feed-collector-client.js. */
export async function collectorCopy(url, init, want) {
  if (!(want?.ttlMs > 0)) return null;
  const href = new URL(url).href;
  want.asked ??= new Set();
  if (want.asked.has(href)) return null; // it couldn't help a moment ago: go straight to the site
  want.asked.add(href);
  const got = await askCollector(href, init, want);
  if (got) want.ageMs = Math.max(want.ageMs || 0, got.ageMs);
  return got;
}

function headerPairs(headers) {
  if (!headers) return [];
  if (typeof headers.forEach === "function" && !Array.isArray(headers)) { const out = []; headers.forEach((v, k) => out.push([k, v])); return out; }
  return Array.isArray(headers) ? headers : Object.entries(headers);
}

/** The key this request is shared under, or null when it must not be shared. */
export function shareKey(input, init = {}) {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : null;
  if (!raw || !/^https?:/i.test(raw)) return null;
  const method = String(init?.method || "GET").toUpperCase();
  const body = init?.body ?? null;
  if (init?.cache === "no-store" || init?.cache === "reload") return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!Object.hasOwn(SHARED_HOSTS, u.hostname) || u.username || u.password) return null;
  const readByPost = method === "POST" && typeof body === "string" && POST_IS_A_READ.has(u.hostname);
  if (!readByPost && (method !== "GET" || body !== null)) return null;
  let accept = "";
  for (const [k, v] of headerPairs(init?.headers)) {
    if (PERSONAL.test(k)) return null;
    if (String(k).toLowerCase() === "accept") accept = String(v);
  }
  u.hash = "";
  return [u.href, accept, init?.redirect || "follow", readByPost ? body : ""].join("\n");
}

function drop(key) {
  const e = _store.get(key);
  if (!e) return;
  _bytes -= e.body.byteLength;
  _store.delete(key);
}

function keep(key, e) {
  drop(key);
  if (e.body.byteLength > MAX_BODY_BYTES) return;
  _store.set(key, e);
  _bytes += e.body.byteLength;
  while (_store.size > MAX_ENTRIES || _bytes > MAX_TOTAL_BYTES) drop(_store.keys().next().value);
}

function restFor(res) {
  const asked = Number(res.headers.get("retry-after")) * SEC;
  return Math.min(REST_MAX_MS, asked > 0 ? asked : REST_MS);
}

// No single caller may cancel a download others are waiting for, so a shared one has its own time limit.
async function download(key, url, init, go, { signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) } = {}) {
  const freshFor = SHARED_HOSTS[new URL(url).hostname];
  const copy = await collectorCopy(url, { ...init, signal }, _direct.getStore() || { ttlMs: freshFor });
  const res = copy?.response || await go(url, { ...init, signal });
  _st.fetched++;
  const body = new Uint8Array(await res.arrayBuffer());
  const headers = headerPairs(res.headers).filter(([k]) => !/^(content-encoding|content-length|transfer-encoding|set-cookie|connection)$/i.test(k));
  const at = _now() - (copy?.ageMs || 0);
  const e = { at, until: at + freshFor, status: res.status, headers, body, url: res.url || url };
  if (res.ok) keep(key, e);
  else {
    _st.failed++;
    if (res.status === 429 || res.status >= 500) keep(key, { ...e, until: _now() + restFor(res) });
  }
  return e;
}

function toResponse(e) {
  const empty = e.status === 204 || e.status === 205 || e.status === 304;
  const r = new Response(empty ? null : e.body, { status: e.status, headers: e.headers });
  r.headers.set("age", String(Math.max(0, Math.round((_now() - e.at) / SEC))));
  try { Object.defineProperty(r, "url", { value: e.url }); } catch { /* informational */ }
  return r;
}

/** Wait for a shared download, but let this caller give up on its own. */
function waitFor(p, signal) {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const quit = () => reject(signal.reason);
    signal.addEventListener("abort", quit, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", quit));
  });
}

/** Read through the shared copy. `go(url, init)` does the real request. */
export async function sharedFetch(input, init, go) {
  const key = shareKey(input, init);
  if (!key) return go(input, init);
  const url = typeof input === "string" ? input : input.href;
  if (_direct.getStore()) return toResponse(await download(key, url, init, go, { signal: init?.signal }));
  const have = _store.get(key);
  if (have) {
    if (_now() < have.until) {
      _store.delete(key); _store.set(key, have); // most recently used last
      _st.shared++;
      return toResponse(have);
    }
    drop(key);
  }
  let p = _inflight.get(key);
  if (p) _st.joined++;
  else {
    p = download(key, url, init, go).finally(() => { if (_inflight.get(key) === p) _inflight.delete(key); });
    p.catch(() => {}); // every caller gets the error through its own wait
    _inflight.set(key, p);
  }
  return toResponse(await waitFor(p, init?.signal));
}

/** Put the shared layer in front of globalThis.fetch. Safe to call twice. */
export function installSharedFetch() {
  const inner = globalThis.fetch;
  if (typeof inner !== "function" || inner.__concordShared) return false;
  const wrapped = function sharedLayerFetch(input, init) {
    return sharedFetch(input, init, (u, i) => inner.call(globalThis, u, i));
  };
  wrapped.__concordShared = true;
  if (inner.__concordAirgapGuard) wrapped.__concordAirgapGuard = true; // still checked, one layer down
  globalThis.fetch = wrapped;
  return true;
}

export function sharedFetchStats() {
  return { ..._st, entries: _store.size, megabytes: Math.round(_bytes / 104857.6) / 10 };
}

export function _resetSharedFetchForTest({ now } = {}) {
  _store.clear(); _inflight.clear(); _bytes = 0;
  _now = now || (() => Date.now());
  for (const k of Object.keys(_st)) _st[k] = 0;
}
