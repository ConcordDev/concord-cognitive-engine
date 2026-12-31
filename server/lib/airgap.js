// server/lib/airgap.js
//
// Air-gap / zero-egress kill-switch.
//
// CONCORD_AIRGAP=1 means this process must not talk to the public internet
// at all: no cloud AI providers, no external moderation, no OAuth JWKS
// fetches, no payment API calls, no feed/corpus/web-search background jobs,
// no model downloads. Local and internal services (loopback, RFC1918,
// *.local / *.internal, and single-label container/service names such as
// "ollama-conscious") keep working, so a fully self-hosted deployment is
// unaffected.
//
// Enforcement is layered, on purpose:
//   1. Feature-level refusals at each cloud surface (byo-providers,
//      free-cloud-router, platform-providers, brain-config, content-safety
//      providers, jwks-verifier, stripe — both lib/stripe.js and
//      economy/stripe.js, the domain-direct Stripe actions, the
//      discord/telegram/email channels, lib/push, transactional SMTP,
//      Signal/iMessage bridges, the Playwright browser engine,
//      Sentry, TURN minting, remote-DB dial, external Redis) return a structured
//      offline error instead of dialling out or faking success.
//   2. Background jobs that exist only to fetch the web (realtime feeds,
//      corpus ingest, RSS/Atom feed manager, conscious web search, entity
//      web exploration) auto-disable.
//   3. installAirgapFetchGuard() wraps globalThis.fetch as the shared
//      backstop: any other code path that tries a non-local URL under
//      air-gap is refused before a socket opens. Redirects are followed
//      manually and every hop is re-checked (a local URL may not 30x to a
//      public host), and named internal hosts are resolve-pinned: every
//      resolved address must be non-public and the connection is pinned
//      to a validated address, so DNS rebinding cannot move it.
//      guardedFetch() is the explicit form for call sites that prefer to
//      check themselves.
//
// Classifier notes (audit D4): cloud metadata endpoints are carved out
// unconditionally — 169.254.169.254, 169.254.170.2, 100.100.100.200,
// fd00:ec2::254, metadata.google.internal and friends are NEVER local,
// not even via the allowlist. Blanket CGNAT (100.64/10), link-local
// (169.254/16) and 0/8 literals are not local either; an operator whose
// internal service genuinely lives on such an address allowlists that
// exact host. Named hosts (single-label, *.local, *.internal, wildcard
// allowlist) must additionally RESOLVE to non-public addresses at fetch
// time; an exact-name allowlist entry is trusted to resolve where the
// operator says, but the connection is still pinned to the address that
// resolution returned. Residual: the DNS query for a named internal host
// goes to the configured resolver (use an internal resolver — compose/k8s
// provide one), and name-based allowance ultimately trusts that resolver's
// answer for the first resolution. See docs/AIRGAP.md "Honest limits".
//
// Operators whose internal services carry dotted names can allowlist them
// with CONCORD_AIRGAP_ALLOW_HOSTS=host1,*.corp.example (exact names and
// "*.suffix" wildcards). That list is the ONLY way a dotted public-looking
// name is treated as internal.
//
// The frontend mirror is NEXT_PUBLIC_CONCORD_AIRGAP=1
// (concord-frontend/lib/airgap.ts). See docs/AIRGAP.md.

import dns from "node:dns/promises";
import net from "node:net";

export const AIRGAP_ERROR_CODE = "airgap_offline";

const TRUTHY = new Set(["1", "true", "yes", "on"]);

/** True when CONCORD_AIRGAP requests zero egress. Read live, never cached. */
export function isAirgapEnabled(env = process.env) {
  return TRUTHY.has(String(env?.CONCORD_AIRGAP || "").trim().toLowerCase());
}

/** Structured offline error. `code` is the machine-readable contract. */
export class AirgapOfflineError extends Error {
  constructor(feature = null, host = null) {
    super(
      feature
        ? `${feature} is unavailable offline (air-gap mode: CONCORD_AIRGAP=1)`
        : "External network access is disabled (air-gap mode: CONCORD_AIRGAP=1)",
    );
    this.name = "AirgapOfflineError";
    this.code = AIRGAP_ERROR_CODE;
    this.offline = true;
    if (feature) this.feature = feature;
    if (host) this.host = host;
  }
}

/** Plain-object form of the refusal, for { ok:false, ... } return shapes. */
export function airgapOfflineResult(feature = null) {
  return {
    ok: false,
    error: AIRGAP_ERROR_CODE,
    reason: AIRGAP_ERROR_CODE,
    code: AIRGAP_ERROR_CODE,
    offline: true,
    ...(feature ? { feature } : {}),
  };
}

function normalizeHost(hostname) {
  return String(hostname || "").trim().toLowerCase()
    .replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

/** "exact" | "wildcard" | null — how `host` matches the operator allowlist. */
function allowlistMatch(host, env) {
  const raw = String(env?.CONCORD_AIRGAP_ALLOW_HOSTS || "");
  if (!raw) return null;
  let wildcard = false;
  for (const entry of raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (entry.startsWith("*.")) {
      if (host.endsWith(entry.slice(1))) wildcard = true;
    } else if (host === entry) {
      return "exact";
    }
  }
  return wildcard ? "wildcard" : null;
}

/**
 * Parse an IPv6 literal into its eight 16-bit groups, or null. Handles
 * "::" compression, leading zeros and an embedded dotted-IPv4 tail, so
 * every spelling of an address classifies identically (audit R1: raw
 * host strings like "fd00:0ec2::254" or "::ffff:0:a9fe:a9fe" must not
 * slip past the metadata carve-out just because no URL parser
 * canonicalized them first).
 */
export function parseIpv6Groups(host) {
  let h = normalizeHost(host);
  if (!h.includes(":")) return null;
  const zone = h.indexOf("%");
  if (zone >= 0) h = h.slice(0, zone);
  // Embedded dotted IPv4 tail counts as two groups.
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  let tail = [];
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return null;
    tail = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    h = h.slice(0, v4.index);
    if (h.endsWith(":")) h = h.slice(0, -1);
    if (!h) return null;
  }
  const halves = h.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side) => {
    if (side === "") return [];
    const parts = side.split(":");
    const groups = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups;
  };
  const head = parseSide(halves[0]);
  if (head === null) return null;
  if (halves.length === 1) {
    const groups = [...head, ...tail];
    return groups.length === 8 ? groups : null;
  }
  const rest = parseSide(halves[1]);
  if (rest === null) return null;
  const missing = 8 - head.length - rest.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...Array(missing).fill(0), ...rest, ...tail];
}

/** IPv4 embedded in an IPv4-mapped IPv6 literal (any spelling), or null. */
function mappedIpv4(host) {
  const g = parseIpv6Groups(host);
  if (!g) return null;
  const mapped = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0
    && g[4] === 0 && g[5] === 0xffff;
  // "::ffff:0:a.b.c.d" — the 0 group before the embedded v4.
  const mappedWithZero = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0
    && g[4] === 0xffff && g[5] === 0;
  if (!mapped && !mappedWithZero) return null;
  return `${(g[6] >> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >> 8) & 0xff}.${g[7] & 0xff}`;
}

const METADATA_HOSTS = new Set([
  "169.254.169.254",        // AWS / Azure / GCP IMDS
  "169.254.170.2",          // AWS ECS task metadata
  "100.100.100.200",        // Alibaba Cloud metadata
  "fd00:ec2::254",          // AWS IPv6 IMDS
  "metadata.google.internal",
  "metadata.google",
  "metadata.goog",
  "metadata",
]);

/**
 * True for cloud metadata endpoints. These are never local/internal under
 * air-gap, whatever the allowlist says — credential exfiltration to IMDS
 * is exactly what the carve-out exists to prevent.
 */
export function isMetadataHost(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (METADATA_HOSTS.has(host)) return true;
  if (host.endsWith(".metadata.google.internal")) return true;
  const mapped = mappedIpv4(host);
  if (mapped && METADATA_HOSTS.has(mapped)) return true;
  // fd00:ec2::254 in any spelling (expanded, zero-padded, compressed).
  const g = parseIpv6Groups(host);
  if (g && g[0] === 0xfd00 && g[1] === 0x0ec2
      && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0
      && g[7] === 0x254) return true;
  return false;
}

function isPrivateIpv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 127 || a === 10) return true; // loopback, RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (host === "0.0.0.0") return true; // unspecified → this host
  // Deliberately NOT blanket-allowed (audit D4): 0/8, 169.254/16
  // link-local, 100.64/10 CGNAT. Allowlist an exact host if needed.
  return false;
}

function isPrivateIpv6(host) {
  const g = parseIpv6Groups(host);
  if (!g) return false;
  if (g.every((x) => x === 0)) return true; // :: unspecified
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  const mapped = mappedIpv4(host);
  if (mapped) return isPrivateIpv4(mapped);
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (metadata carved earlier)
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  return false;
}

/**
 * Broader non-public test for RESOLVED addresses: a named internal host
 * may legitimately resolve to a CGNAT (tailscale), link-local or 0/8
 * address — what it may not resolve to is a public address or a metadata
 * endpoint. Literal URLs to those ranges still need an exact allowlist
 * entry (isLocalOrInternalHost); resolution is where the name earns it.
 */
function isNonPublicIp(address) {
  const host = normalizeHost(address);
  if (!host || isMetadataHost(host)) return false;
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0) return true; // 0/8 "this network"
    if (a === 169 && b === 254) return true; // link-local (metadata carved above)
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT shared space
  }
  return false;
}

/**
 * True when `hostname` is loopback / private / internal and may be reached
 * under air-gap (subject to resolve-pinning at fetch time for names).
 * Single-label names (no dot) are container/service names on an internal
 * network. Metadata endpoints are never local.
 */
export function isLocalOrInternalHost(hostname, env = process.env) {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (isMetadataHost(host)) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) return true;
  if (!host.includes(".") && !host.includes(":")) return true; // service name
  return allowlistMatch(host, env) !== null;
}

/** Extract the hostname from a URL string / URL / Request-like, or null. */
export function urlHostname(input) {
  try {
    const raw = typeof input === "string"
      ? input
      : (input && typeof input.url === "string" ? input.url : String(input || ""));
    if (!raw) return null;
    // Relative URLs are same-origin by construction. Protocol-relative
    // (//host) and backslash forms are NOT relative — browsers and the
    // WHATWG URL parser resolve them to a host.
    if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) return null;
    const normalized = raw.startsWith("//") || raw.startsWith("\\\\") || raw.startsWith("/\\")
      ? `https://${raw.replace(/^[/\\]+/, "")}`
      : raw;
    return new URL(normalized).hostname || null;
  } catch {
    return null;
  }
}

/**
 * Throw AirgapOfflineError when air-gap is on and `input` points at a
 * non-local host. Inert (returns true) when air-gap is off, and for
 * relative / local / internal URLs. Name-based only; the fetch guard
 * additionally resolve-pins named hosts.
 */
export function assertEgressAllowed(input, { env = process.env, feature = null } = {}) {
  if (!isAirgapEnabled(env)) return true;
  const host = urlHostname(input);
  if (!host) return true;
  if (isLocalOrInternalHost(host, env)) return true;
  throw new AirgapOfflineError(feature, host);
}

/**
 * Throw when a feature is inherently external (cloud provider, payment API,
 * external moderation...) and air-gap is on, regardless of URL shape.
 * `localUrl` may exempt a call that genuinely targets a local endpoint
 * (e.g. a local OpenAI-compatible server).
 */
export function assertFeatureAllowed(feature, { env = process.env, localUrl = null } = {}) {
  if (!isAirgapEnabled(env)) return true;
  if (localUrl) {
    const host = urlHostname(localUrl);
    if (host && isLocalOrInternalHost(host, env)) return true;
  }
  throw new AirgapOfflineError(feature, localUrl ? urlHostname(localUrl) : null);
}

/**
 * Browser-engine gate (audit M2): a headless Chromium is a separate
 * process the fetch guard never sees, so navigation targets are
 * classified before launch. Under air-gap only http(s) URLs to
 * local/internal hosts may be navigated to (plus about:blank/data:/
 * blob:, which dial nothing); everything else — public hosts, metadata,
 * non-http schemes like file: — is refused. Returns null when allowed,
 * or the structured offline result when refused. Inert when air-gap
 * is off. Named internal hosts still resolve inside Chromium, so the
 * engine also route-intercepts every subresource request; DNS
 * rebinding of a named internal host remains a network-layer residual
 * (docs/AIRGAP.md).
 */
export function airgapBrowserRefusal(url, feature = "browser") {
  if (!isAirgapEnabled()) return null;
  const raw = String(url || "").trim();
  if (raw === "about:blank" || raw.startsWith("data:") || raw.startsWith("blob:")) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return airgapOfflineResult(feature);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return airgapOfflineResult(feature);
  }
  if (!isLocalOrInternalHost(parsed.hostname)) return airgapOfflineResult(feature);
  return null;
}

/** Same classification for one intercepted browser subresource request. */
export function airgapBrowserRequestAllowed(url) {
  if (!isAirgapEnabled()) return true;
  const raw = String(url || "").trim();
  if (raw.startsWith("data:") || raw.startsWith("blob:") || raw.startsWith("about:")) return true;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) return false;
  return isLocalOrInternalHost(parsed.hostname);
}

// ── Resolve-pinning ────────────────────────────────────────────────────────
// Named internal hosts are resolved once per fetch; every returned
// address must be non-public (metadata never), and the TCP connection is
// pinned to a validated address via an undici Agent dispatcher — the same
// mechanism as lib/ssrf-guard.js fetchWithPinnedIp — so a rebind between
// check and connect cannot move the connection. Exact-allowlisted names
// may resolve to a public address the operator named, but are still
// pinned to what that resolution returned. Fail closed: a name that does
// not resolve, resolves public (unallowlisted), or cannot be pinned is
// refused as airgap_offline rather than dialled unpinned.

const _pinnedAgents = new Map();
const UNDICI = "undici";

async function pinnedDispatcher(address, family) {
  const key = `${family}:${address}`;
  const cached = _pinnedAgents.get(key);
  if (cached) return cached;
  // Named through a constant: this file is also loaded by browser-side tests,
  // whose bundler resolves literal imports even on paths that never run.
  const { Agent } = await import(/* @vite-ignore */ UNDICI);
  const dispatcher = new Agent({
    connect: {
      lookup: (_hostname, _opts, cb) => cb(null, [{ address, family }]),
    },
  });
  Object.defineProperty(dispatcher, "__concordPinnedIp", { value: address });
  if (_pinnedAgents.size >= 64) _pinnedAgents.clear();
  _pinnedAgents.set(key, dispatcher);
  return dispatcher;
}

/**
 * Dispatcher pinning `host` to a validated resolved address, or null when
 * no pin is needed (IP literal / localhost — already classified).
 * Throws AirgapOfflineError when the name must not be dialled.
 */
async function resolvePinDispatcher(host, env, feature) {
  const bare = normalizeHost(host);
  if (net.isIP(bare) || bare === "localhost" || bare.endsWith(".localhost")) return null;
  let addresses;
  try {
    addresses = await dns.lookup(bare, { all: true, verbatim: true });
  } catch {
    throw new AirgapOfflineError(feature, bare);
  }
  if (!addresses || addresses.length === 0) throw new AirgapOfflineError(feature, bare);
  const exactAllowlisted = allowlistMatch(bare, env) === "exact";
  for (const { address } of addresses) {
    if (isMetadataHost(address)) throw new AirgapOfflineError(feature, bare);
    if (!exactAllowlisted && !isNonPublicIp(address)) {
      throw new AirgapOfflineError(feature, bare);
    }
  }
  const first = addresses[0];
  try {
    return await pinnedDispatcher(first.address, first.family === 6 ? 6 : 4);
  } catch {
    // Cannot pin → do not dial unpinned.
    throw new AirgapOfflineError(feature, bare);
  }
}

// ── Redirect-rechecking fetch core ─────────────────────────────────────────

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CREDENTIAL_HEADERS = [
  "authorization", "cookie", "proxy-authorization",
  "x-api-key", "api-key", "apikey",
  "x-auth-token", "auth-token", "x-access-token", "access-token",
  "x-session-token", "x-amz-security-token",
];
const MAX_REDIRECTS = 20; // fetch-spec bound

async function airgapFetch(transport, input, init, { env = process.env, feature = "fetch" } = {}) {
  if (!isAirgapEnabled(env)) return transport(input, init);

  // Normalize Request-object inputs so redirects can be re-issued.
  let url = typeof input === "string" ? input : input?.url;
  if (!url || typeof url !== "string") return transport(input, init);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    // Relative or malformed: let the transport produce its own error.
    return transport(input, init);
  }
  const redirectMode = init?.redirect || input?.redirect || "follow";
  let method = String(init?.method || input?.method || "GET").toUpperCase();
  const headers = new Headers(init?.headers || input?.headers || {});
  let body = init?.body;
  if (body === undefined && input && typeof input === "object" && input.body
      && method !== "GET" && method !== "HEAD" && typeof input.clone === "function") {
    try {
      const buf = await input.clone().arrayBuffer();
      if (buf.byteLength > 0) body = buf;
    } catch { /* body unreadable; transport will surface it */ }
  }
  const callerDispatcher = init?.dispatcher || null;
  const callerPinned = callerDispatcher
    ? String(callerDispatcher.__concordPinnedIp || "")
    : "";

  for (let hop = 0; ; hop++) {
    const host = parsed.hostname;
    if (!isLocalOrInternalHost(host, env)) {
      throw new AirgapOfflineError(feature, normalizeHost(host));
    }
    let dispatcher = null;
    if (hop === 0 && callerDispatcher) {
      // A dispatcher-carrying call went through the SSRF guard's pinned-IP
      // path; decide on the pinned address, not the URL text. An unmarked
      // dispatcher could pin anywhere — refuse it offline.
      if (!callerPinned || !isNonPublicIp(callerPinned)) {
        throw new AirgapOfflineError(feature, callerPinned || normalizeHost(host));
      }
      dispatcher = callerDispatcher;
    } else {
      dispatcher = await resolvePinDispatcher(host, env, feature);
    }

    const hopInit = {
      ...init,
      method,
      headers,
      redirect: "manual",
      ...(dispatcher ? { dispatcher } : {}),
    };
    if (!dispatcher) delete hopInit.dispatcher;
    if (body === undefined || method === "GET" || method === "HEAD") delete hopInit.body;
    else hopInit.body = body;

    const res = await transport(parsed.toString(), hopInit);
    const location = res?.headers?.get?.("location");
    if (!REDIRECT_STATUSES.has(res.status) || !location) return res;
    if (redirectMode === "manual") return res;
    try { await res.body?.cancel(); } catch { /* hop body is not needed */ }
    if (redirectMode === "error") {
      throw new TypeError("fetch failed: redirect mode is set to error");
    }
    if (hop >= MAX_REDIRECTS) {
      throw new TypeError(`Maximum redirect count exceeded (${MAX_REDIRECTS})`);
    }
    let next;
    try {
      next = new URL(location, parsed);
    } catch {
      throw new AirgapOfflineError(feature, normalizeHost(host));
    }
    if (next.protocol !== "http:" && next.protocol !== "https:") {
      throw new AirgapOfflineError(feature, normalizeHost(next.hostname));
    }
    // Fetch-spec method rewriting: 303 turns anything but HEAD into a
    // bodyless GET; 301/302 do the same for POST.
    if ((res.status === 303 && method !== "HEAD")
        || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
      headers.delete("content-type");
      headers.delete("content-length");
    }
    // Credentials never cross an origin boundary — the fetch-spec pair
    // (authorization/cookie) plus the API-key/token headers Concord's
    // own clients send (audit R2: x-api-key reached a second local
    // origin). Stripping extra headers on a cross-origin redirect is
    // always safe; same-origin redirects keep everything.
    if (next.origin !== parsed.origin) {
      for (const h of CREDENTIAL_HEADERS) headers.delete(h);
    }
    headers.delete("host");
    parsed = next; // re-checked at the top of the loop, before any dial
  }
}

/** The platform fetch with the egress guard (redirects + resolve-pin) applied. */
export async function guardedFetch(input, init, opts = {}) {
  const env = opts.env || process.env;
  const transport = opts.transport || globalThis.fetch;
  // Off, or the process-wide guard is already installed on this transport.
  if (!isAirgapEnabled(env) || transport?.__concordAirgapGuard) return transport(input, init);
  return airgapFetch(transport, input, init, { env, feature: opts.feature || "fetch" });
}

let _guardInstalled = false;

/**
 * Shared backstop: wrap globalThis.fetch so every outbound call in this
 * process is checked — initial URL, every redirect hop, and the resolved
 * address of named internal hosts. Installed once, only under air-gap;
 * returns whether the guard is active. The wrapper re-reads the env on
 * each call, so clearing CONCORD_AIRGAP (tests, operator override)
 * restores plain fetch behaviour without unwrapping.
 *
 * Note: this guards fetch-based egress. Native-socket paths are refused
 * at their feature surface (Stripe SDK, channels, push) and by the
 * network layer; see docs/AIRGAP.md.
 */
export function installAirgapFetchGuard(env = process.env) {
  if (!isAirgapEnabled(env)) return false;
  if (_guardInstalled) return true;
  const realFetch = globalThis.fetch;
  if (typeof realFetch !== "function") return false;
  const wrapped = function airgapGuardedFetch(input, init) {
    if (!isAirgapEnabled()) return realFetch.call(this, input, init);
    return airgapFetch(realFetch, input, init, { feature: "fetch" });
  };
  wrapped.__concordAirgapGuard = true;
  globalThis.fetch = wrapped;
  _guardInstalled = true;
  return true;
}

/**
 * Hugging Face transformers local-only configuration for air-gap.
 * Returns null when air-gap is off (remote model fetch stays allowed).
 * Under air-gap: allowRemoteModels=false and models resolve only from
 * CONCORD_MODELS_DIR (default ~/.concord/models, shared with studio-stems),
 * laid out as <dir>/Xenova/all-MiniLM-L6-v2/... — see docs/AIRGAP.md for
 * the pre-bundle hooks that populate it at image-build time.
 */
export function hfLocalModelConfig(env = process.env) {
  if (!isAirgapEnabled(env)) return null;
  const home = env.HOME || "";
  const dir = env.CONCORD_MODELS_DIR || (home ? `${home}/.concord/models` : ".concord/models");
  return {
    allowRemoteModels: false,
    localModelPath: dir,
    cacheDir: dir,
    localFilesOnly: true,
  };
}

/** Apply hfLocalModelConfig to a @huggingface/transformers `env` object. */
export function configureTransformersEnv(hfEnv, env = process.env) {
  const cfg = hfLocalModelConfig(env);
  if (!cfg || !hfEnv) return cfg;
  hfEnv.allowRemoteModels = false;
  hfEnv.localModelPath = cfg.localModelPath;
  hfEnv.cacheDir = cfg.cacheDir;
  return cfg;
}
