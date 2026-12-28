// server/lib/guardian/scope-guard.js
//
// Guardian permission lock (B5). Nothing external is fetched unless ALL of:
//   - the engagement is in `scanning` state (which itself required a signed
//     agreement + proof of control to reach `authorized`),
//   - the stop switch is off,
//   - now is inside the agreed window,
//   - the URL host exactly matches a scoped host (no wildcards, no suffix
//     tricks), https off-loopback,
//   - the method is non-destructive (GET/HEAD; POST only when the scope
//     explicitly allows it),
//   - the per-engagement rate limit has budget.
// Scope is rechecked on every request AND every redirect hop: a redirect
// to an out-of-scope target is refused before that target is fetched.

import crypto from "node:crypto";
import dns from "node:dns/promises";

export const DESTRUCTIVE_METHODS = Object.freeze(["DELETE", "PUT", "PATCH"]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function issueProofToken() {
  return crypto.randomBytes(24).toString("base64url");
}

export function isLoopbackHost(hostname) {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost");
}

/** Validate a scope object at engagement creation. Returns {ok} or {ok:false, reason}. */
export function validateScope(scope) {
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) return { ok: false, reason: "scope_required" };
  const kind = scope.kind || "external";
  if (!["external", "local"].includes(kind)) return { ok: false, reason: "scope_kind_invalid" };
  const hosts = Array.isArray(scope.hosts) ? scope.hosts : [];
  if (kind === "external" && !hosts.length) return { ok: false, reason: "scope_hosts_required" };
  if (hosts.length > 50) return { ok: false, reason: "scope_hosts_too_many" };
  for (const host of hosts) {
    if (typeof host !== "string" || !host.trim()) return { ok: false, reason: "scope_host_invalid" };
    if (host.includes("*")) return { ok: false, reason: "scope_wildcard_hosts_not_allowed" };
    if (/[\s/@]/.test(host)) return { ok: false, reason: "scope_host_invalid" };
    // host or host:port only — no paths, no schemes.
    if (!/^[a-zA-Z0-9._-]+(:\d{1,5})?$/.test(host) && !/^\[[0-9a-fA-F:]+\](:\d{1,5})?$/.test(host)) {
      return { ok: false, reason: "scope_host_invalid" };
    }
  }
  const rate = scope.ratePerMin;
  if (rate != null && (!Number.isFinite(Number(rate)) || Number(rate) < 1 || Number(rate) > 600)) {
    return { ok: false, reason: "scope_rate_invalid" };
  }
  return { ok: true };
}

function scopedHostMatches(scopeHosts, url) {
  return !!matchedScopeHost(scopeHosts, url);
}
function matchedScopeHost(scopeHosts, url) {
  const urlHostPort = url.port ? `${url.hostname}:${url.port}` : url.hostname;
  return scopeHosts.find((h) => {
    const host = String(h).toLowerCase();
    // A scoped "host:port" pins the port too; a bare "host" allows the
    // scheme's default port only (url.port is "" for defaults).
    if (host.includes(":") && !host.startsWith("[")) return host === urlHostPort.toLowerCase();
    if (host.startsWith("[")) return host === urlHostPort.toLowerCase() || host === `[${url.hostname}]`.toLowerCase();
    return host === url.hostname.toLowerCase() && !url.port;
  }) || null;
}

/** Hosts with a recorded proof of control (new per-host shape + legacy). */
export function proofVerifiedHosts(engagement) {
  const proof = engagement?.proof;
  if (!proof || typeof proof !== "object") return [];
  if (proof.hosts && typeof proof.hosts === "object") {
    return Object.entries(proof.hosts)
      .filter(([, v]) => v && v.verifiedAt)
      .map(([h]) => h.toLowerCase());
  }
  return proof.host ? [String(proof.host).toLowerCase()] : [];
}

/**
 * Pure permission decision for one request against an engagement row
 * (as returned by store.getEngagement). No I/O.
 */
export function checkRequestAllowed(engagement, rawUrl, { method = "GET", now = Date.now() } = {}) {
  if (!engagement) return { ok: false, reason: "engagement_required" };
  if (engagement.stopSwitch) return { ok: false, reason: "stop_switch_on" };
  if (engagement.state !== "scanning") return { ok: false, reason: "not_scanning", state: engagement.state };
  const scope = engagement.scope || {};
  if (scope.kind === "local") return { ok: false, reason: "local_scope_no_external_requests" };
  if (engagement.windowStart != null && now < engagement.windowStart) return { ok: false, reason: "before_window" };
  if (engagement.windowEnd != null && now > engagement.windowEnd) return { ok: false, reason: "after_window" };
  const verb = String(method || "GET").toUpperCase();
  if (DESTRUCTIVE_METHODS.includes(verb)) return { ok: false, reason: "destructive_method_forbidden" };
  if (!SAFE_METHODS.has(verb) && !(verb === "POST" && scope.allowPost === true)) {
    return { ok: false, reason: "method_not_allowed" };
  }
  let url;
  try { url = new URL(String(rawUrl)); } catch { return { ok: false, reason: "url_invalid" }; }
  if (url.username || url.password) return { ok: false, reason: "url_credentials_forbidden" };
  if (url.protocol === "http:") {
    if (!isLoopbackHost(url.hostname)) return { ok: false, reason: "https_required" };
  } else if (url.protocol !== "https:") {
    return { ok: false, reason: "scheme_not_allowed" };
  }
  const matched = matchedScopeHost(Array.isArray(scope.hosts) ? scope.hosts : [], url);
  if (!matched) {
    return { ok: false, reason: "host_out_of_scope", host: url.host };
  }
  // Auditor fix 5: proof of control is per host. A proof recorded for one
  // scoped host never authorizes requests to another scoped host.
  const proven = proofVerifiedHosts(engagement);
  if (!proven.includes(String(matched).toLowerCase())
      && !proven.includes(url.host.toLowerCase())
      && !proven.includes(url.hostname.toLowerCase())) {
    return { ok: false, reason: "proof_required_for_host", host: url.host };
  }
  return { ok: true, url: url.toString() };
}

// Per-engagement rate budget (token bucket, in-process; the engagement row
// is re-read by callers so stop-switch/window changes take effect at once).
const _buckets = new Map();
export function _resetGuardianRateForTest() { _buckets.clear(); }
function tryConsumeRate(engagement, now = Date.now()) {
  const perMin = Math.min(600, Math.max(1, Number(engagement.scope?.ratePerMin) || 60));
  let bucket = _buckets.get(engagement.id);
  if (!bucket) { bucket = { tokens: perMin, last: now }; _buckets.set(engagement.id, bucket); }
  bucket.tokens = Math.min(perMin, bucket.tokens + ((now - bucket.last) / 60000) * perMin);
  bucket.last = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

/** Read a response body streaming, stopping (and cancelling) at the cap. */
export async function readBodyCapped(res, maxBodyBytes) {
  const reader = res?.body?.getReader?.();
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { text: buf.subarray(0, maxBodyBytes).toString("utf8"), truncated: buf.length > maxBodyBytes };
  }
  const chunks = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    if (total + chunk.length > maxBodyBytes) {
      chunks.push(chunk.subarray(0, Math.max(0, maxBodyBytes - total)));
      truncated = true;
      try { await reader.cancel(); } catch { /* already closed */ }
      break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

/**
 * Fetch a URL under the permission lock. Redirects are followed manually
 * (max 5) with the full scope check re-run on every hop BEFORE fetching it.
 * Response body is capped. Never throws for policy refusals.
 */
export async function fetchGuarded(engagement, rawUrl, {
  method = "GET", headers = {}, body = undefined,
  fetchImpl = globalThis.fetch, maxRedirects = 5, maxBodyBytes = 512 * 1024,
  timeoutMs = 15000, now = undefined, nowFn = null, reloadEngagement = null,
} = {}) {
  let current = String(rawUrl);
  let verb = String(method || "GET").toUpperCase();
  let currentEngagement = engagement;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    // Auditor fix 7: re-read the engagement from the DB before EVERY hop
    // (and re-read the clock), so a stop switch flipped or a window that
    // ends mid-redirect-chain halts the next hop. A stale snapshot taken
    // before hop 1 must not carry the whole chain.
    if (typeof reloadEngagement === "function") {
      const fresh = await reloadEngagement();
      if (!fresh) return { ok: false, reason: "engagement_not_found", hops: hop };
      currentEngagement = fresh.engagement || fresh;
    }
    const hopNow = typeof nowFn === "function" ? nowFn()
      : (now != null && !reloadEngagement ? now : Date.now());
    const check = checkRequestAllowed(currentEngagement, current, { method: verb, now: hopNow });
    if (!check.ok) {
      return { ok: false, reason: hop > 0 ? "redirect_out_of_scope" : check.reason, detail: check, hops: hop };
    }
    if (!tryConsumeRate(currentEngagement, hopNow)) return { ok: false, reason: "rate_limited", hops: hop };
    let res;
    try {
      res = await fetchImpl(current, {
        method: verb,
        headers,
        body: verb === "GET" || verb === "HEAD" ? undefined : body,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return { ok: false, reason: "fetch_failed", error: String(err?.message || err), hops: hop };
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      try { await res.body?.cancel?.(); } catch { /* redirect body discarded */ }
      const location = res.headers?.get?.("location");
      if (!location) return { ok: false, reason: "redirect_without_location", status: res.status, hops: hop };
      if (hop === maxRedirects) return { ok: false, reason: "too_many_redirects", hops: hop };
      try { current = new URL(location, current).toString(); }
      catch { return { ok: false, reason: "redirect_url_invalid", hops: hop }; }
      if (res.status === 303) verb = "GET";
      continue;
    }
    try {
      // Auditor fix 7: stream with a hard cap — never buffer an unbounded
      // body whole and slice afterwards.
      const { text, truncated } = await readBodyCapped(res, maxBodyBytes);
      return {
        ok: true, status: res.status, url: current, hops: hop,
        headers: Object.fromEntries(res.headers?.entries?.() || []),
        body: text, truncated,
      };
    } catch (err) {
      return { ok: false, reason: "body_read_failed", error: String(err?.message || err), status: res.status, hops: hop };
    }
  }
  return { ok: false, reason: "too_many_redirects", hops: maxRedirects };
}

/**
 * Proof of control via DNS TXT: the client publishes
 *   _concord-guardian.<host>  TXT  "concord-guardian-verify=<token>"
 * (the bare host is also checked). Resolver injectable for tests/fixtures.
 */
export async function verifyDnsProof(host, token, { resolveTxt = dns.resolveTxt } = {}) {
  const bare = String(host || "").replace(/:\d+$/, "");
  if (!bare || !token) return { ok: false, reason: "host_and_token_required" };
  const expected = `concord-guardian-verify=${token}`;
  for (const name of [`_concord-guardian.${bare}`, bare]) {
    try {
      const records = await resolveTxt(name);
      const flat = (records || []).map((chunks) => (Array.isArray(chunks) ? chunks.join("") : String(chunks)));
      if (flat.some((r) => r.trim() === expected)) return { ok: true, method: "dns_txt", name };
    } catch { /* try next name */ }
  }
  return { ok: false, reason: "dns_txt_not_found" };
}

/**
 * Proof of control via a well-known file the client places on the host:
 *   GET /.well-known/concord-guardian.txt  containing the verify line.
 * This single pre-authorization fetch is the verification step itself:
 * exact host, fixed path, https off-loopback, no redirects followed.
 */
export async function verifyHttpProof(host, token, { scheme = "https", fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  if (!host || !token) return { ok: false, reason: "host_and_token_required" };
  const hostname = String(host).replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  if (scheme === "http" && !isLoopbackHost(hostname)) return { ok: false, reason: "https_required" };
  if (scheme !== "https" && scheme !== "http") return { ok: false, reason: "scheme_not_allowed" };
  const url = `${scheme}://${host}/.well-known/concord-guardian.txt`;
  let res;
  try {
    res = await fetchImpl(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    return { ok: false, reason: "fetch_failed", error: String(err?.message || err) };
  }
  if (res.status !== 200) return { ok: false, reason: "proof_file_not_found", status: res.status };
  const { text } = await readBodyCapped(res, 4096);
  const expected = `concord-guardian-verify=${token}`;
  return text.split(/\r?\n/).some((line) => line.trim() === expected)
    ? { ok: true, method: "http_token", url }
    : { ok: false, reason: "proof_token_mismatch" };
}
