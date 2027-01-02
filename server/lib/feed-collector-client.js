// server/lib/feed-collector-client.js
//
// The live server's side of the feed collector (workers/feed-collector.js), a small program on
// another machine that downloads public pages, keeps them in its memory and archives the feeds.
//
//   CONCORD_FEED_COLLECTOR_URL     e.g. http://127.0.0.1:5095. Loopback or a private-mesh address only.
//   CONCORD_FEED_COLLECTOR_TOKEN   the same secret on both machines, 24 characters or more
//
// Without both settings nothing here runs. With them, the shared caches (lib/feed-cache.js and
// lib/shared-fetch.js) ask the collector first. Anything but a clear answer from it (off, slow,
// it can't reach the site either) means the request goes straight to the site, as it always did.

import net from "node:net";
import { isPrivateCaller, MIN_SHARED_TOKEN } from "./private-caller.js";
import { isAirgapEnabled } from "./airgap.js";
import { fetchWithPinnedIp } from "./ssrf-guard.js";

const WAIT_MS = 12_000;
const MAX_BYTES = 32 * 1024 * 1024;
const REST_AFTER = 3;          // this many misses in a row ...
const REST_MS = 60_000;        // ... and it isn't asked again for a minute
/** An address that carries a key or a sign-in stays on this machine. */
const SECRET_IN_URL = /[?&;][^=&]*(key|token|secret|passw|auth|sig|appid|app_id|client_?id|session|email|mailto)[^=&]*=/i;
const PLAIN_HEADERS = new Set(["accept", "user-agent", "accept-language"]);

let _misses = 0, _restUntil = 0;
/** Through the guard, pinned to the address collectorAddress() checked. It must be an IP, so nothing is looked up. */
function fetchOurs(url, init) {
  const parsed = new URL(url), ip = parsed.hostname.replace(/^\[|\]$/g, ""), family = net.isIP(ip);
  if (!family || !isPrivateCaller(ip)) throw new Error("collector address must be a private IP");
  return fetchWithPinnedIp({ ok: true, url, hostname: parsed.hostname, resolvedIp: ip, family, parsed }, { ...init, timeoutMs: WAIT_MS, maxBytes: MAX_BYTES });
}
let _fetch = fetchOurs;
const _st = { answered: 0, missed: 0, lastError: null, lastAnsweredAt: null };

export function collectorAddress(env = process.env) {
  const raw = env.CONCORD_FEED_COLLECTOR_URL, token = env.CONCORD_FEED_COLLECTOR_TOKEN || "";
  if (!raw || token.length < MIN_SHARED_TOKEN) return null;
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol) || !isPrivateCaller(u.hostname.replace(/^\[|\]$/g, ""))) return null;
    return { base: u.origin, token };
  } catch { return null; }
}

function plainHeaders(headers) {
  const out = {};
  if (!headers) return out;
  const pairs = typeof headers.entries === "function" ? [...headers.entries()] : Object.entries(headers);
  for (const [k, v] of pairs) {
    const name = String(k).toLowerCase();
    if (!PLAIN_HEADERS.has(name)) return null; // anything unusual might be personal
    out[name] = String(v);
  }
  return out;
}

/**
 * Ask the collector for a page. Resolves to { response, ageMs }, or null when it can't help.
 * @param {string|URL} url
 * @param {object} init         what `fetch` was given
 * @param {{ttlMs: number, feed?: boolean}} want   how old a copy may be; `feed` = keep it fresh and archive it
 */
export async function askCollector(url, init = {}, { ttlMs, feed = false } = {}) {
  const at = collectorAddress();
  if (!at || !(ttlMs > 0) || isAirgapEnabled() || Date.now() < _restUntil) return null;
  const href = String(url);
  if (String(init?.method || "GET").toUpperCase() !== "GET" || init?.body || !/^https?:/i.test(href) || SECRET_IN_URL.test(href)) return null;
  const headers = plainHeaders(init?.headers);
  if (!headers) return null;
  try {
    const signals = [AbortSignal.timeout(WAIT_MS), init?.signal].filter(Boolean);
    const res = await _fetch(`${at.base}/page`, {
      method: "POST", redirect: "error", signal: AbortSignal.any(signals),
      headers: { authorization: `Bearer ${at.token}`, "content-type": "application/json" },
      body: JSON.stringify({ url: href, headers, ttlMs: Math.round(ttlMs), feed }),
    });
    if (res.status !== 200) throw new Error((await res.text().catch(() => "")).slice(0, 120) || `collector ${res.status}`);
    // The site's own answer, "not found" and "slow down" included: asking it again from here would be rude.
    const status = Number(res.headers.get("x-page-status"));
    if (!status) throw new Error("that wasn't the collector"); // it says so on every page it hands over
    const body = new Uint8Array(await res.arrayBuffer());
    const ageMs = Math.max(0, Number(res.headers.get("x-page-age-ms")) || 0);
    const answerHeaders = { "content-type": res.headers.get("content-type") || "" };
    const wait = res.headers.get("x-page-retry-after");
    if (wait) answerHeaders["retry-after"] = wait;
    const response = new Response(status === 204 || status === 205 ? null : body, { status, headers: answerHeaders });
    try { Object.defineProperty(response, "url", { value: href }); } catch { /* informational */ }
    _misses = 0; _st.answered++; _st.lastAnsweredAt = new Date().toISOString();
    return { response, ageMs };
  } catch (e) {
    if (init?.signal?.aborted) return null; // the caller gave up; that says nothing about the collector
    _st.missed++; _st.lastError = String(e?.message || e).slice(0, 160);
    if (++_misses >= REST_AFTER) { _misses = 0; _restUntil = Date.now() + REST_MS; }
    return null;
  }
}

/**
 * The copies of a feed the collector archived after `after` (ms), oldest first: what this server
 * missed while it was off. [] when there is no collector or nothing was archived.
 */
export async function missedCopies(url, after, limit = 20) {
  const at = collectorAddress();
  if (!at || isAirgapEnabled() || Date.now() < _restUntil) return [];
  try {
    const res = await _fetch(`${at.base}/history`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(WAIT_MS),
      headers: { authorization: `Bearer ${at.token}`, "content-type": "application/json" },
      body: JSON.stringify({ url: String(url), after, limit }),
    });
    const got = res.ok ? await res.json() : null;
    return Array.isArray(got?.copies) ? got.copies : [];
  } catch { return []; }
}

/** For the admin screen: is one set up, and is it answering? */
export function collectorStatus() {
  return { configured: !!collectorAddress(), resting: Date.now() < _restUntil, ..._st };
}

export function _resetCollectorForTest({ fetchImpl } = {}) {
  _misses = 0; _restUntil = 0;
  _fetch = fetchImpl || fetchOurs;
  Object.assign(_st, { answered: 0, missed: 0, lastError: null, lastAnsweredAt: null });
}
