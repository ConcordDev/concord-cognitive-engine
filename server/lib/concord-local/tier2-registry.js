// Concord Local Tier 2 — server half of the paired-device companion.
//
// A paired daemon (the user's own machine) dials home outbound-only:
// it claims a short pairing code once, then heartbeats, long-polls for
// tool calls, and posts results back. The server never reaches into
// the device; it queues a call and the daemon decides, under its local
// grants / never-list / approval gates, whether to run it.
//
//   user   POST /api/local/pair/start    → { code "XXXX-XXXX", expiresAt }
//   daemon POST /api/local/pair/claim    → { deviceId, deviceToken, userId }
//   daemon POST /api/local/device/heartbeat { grants, paused, version, watchEvents? }
//   daemon GET  /api/local/device/poll?wait=ms → { call }
//   daemon POST /api/local/device/result { callId, result }
//   user   GET  /api/local/devices · DELETE /api/local/devices/:id
//   user   POST /api/local/devices/:id/challenge      → root spot-check now
//   user   POST /api/local/devices/:id/root-reconfirm → accept a changed root
//
// Root spot-checks (daemon-root misreport mitigation): the server queues
// a server-only tool call "local.challenge" {nonce, workspaceId} — on the
// first heartbeat after pairing (claim carries no grants yet), when a new
// workspace appears, every ROOT_CHALLENGE_INTERVAL_MS thereafter, and on
// owner demand. The daemon answers {workspaceId, rootHash, nonce,
// rootPath?} where rootHash = sha256(realpath of the grant root), plus a
// device-signed receipt whose SIGNED body binds tool/callId/workspaceId/
// nonce/rootHash (and rootPath when sent; flat fields or a nested
// `challenge` object). The server verifies nonce echo + signature against
// the registered key + that binding, then pins rootHash first-seen per
// device+workspace: a later different hash flags rootChanged in the device
// listing and blocks tool calls to that device until the owner re-confirms
// the new root (or re-pairs). Honest limit: a hash alone cannot prove a
// path or evaluate root allow/deny policy — pinning detects CHANGE, it
// does not prove the path. Only an optional signed rootPath (checked
// sha256(rootPath) === rootHash) is policy-evaluated; without one the
// check is labelled "unverified-path" and root policy is NOT evaluated
// server-side (the daemon enforces pinned policy on-device; a lying
// daemon omitting the path evades server policy — named residual).
// A lying daemon can still lie
// consistently from first sight; this catches drift/repointing after pin.
//
// This module is the framework-agnostic core: handlers take plain
// argument objects and return { ok, status?, ... } envelopes, so the
// express wrapper (routes/concord-local.js) stays thin and tests run
// with no dependencies. State is in-memory Maps; device records are
// mirrored best-effort into globalThis._concordSTATE.concordLocalDevices
// (the server's persisted STATE) when present. Pairing codes are
// ephemeral by design and stored only as hashes, as are device tokens.
//
// Trust rules (DESIGN §5): a device token authenticates exactly one
// device of exactly one user; revocation kills the token and fails
// queued calls honestly. Execution receipts are device-signed
// (Ed25519, schema concord-local-tier2-receipt/1, sorted-json-v1
// canonical bytes via receipts/attest.js) and verified against the
// public key registered at pairing. A forged/invalid receipt is
// dropped and labelled — the tool result itself still stands, because
// a bad receipt proves nothing about the result either way — and the
// server countersigns only "received exactly this claim", exactly as
// Tier 1 does for unsigned client receipts. Approval-shaped input is
// stripped before a call is queued: a model cannot approve its own
// write/exec; approval lives on the device with the person.

import crypto from "node:crypto";
import { canonicalJson, keyIdForRawPublic, publicKeyFromRaw, sha256Hex } from "../receipts/attest.js";
import { countersignCustody } from "../receipts/declarations.js";
import { capGrants, effectivePolicy, rootViolation } from "./policy.js";
import { approvalPublicKeyB64, approvalPublicKeys } from "./approval-token.js";
import { ingestWatchEvents } from "./watch.js";

export const TIER2_RECEIPT_SCHEMA = "concord-local-tier2-receipt/1";
export const PAIR_TTL_MS = 5 * 60 * 1000;
export const PAIR_START_LIMIT = 5;
export const ONLINE_WINDOW_MS = 60 * 1000;
export const ROOT_CHALLENGE_TOOL = "local.challenge";
export const ROOT_CHALLENGE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const ROOT_CHALLENGE_TTL_MS = 10 * 60 * 1000;
// Auto challenges dispatch after a short grace (and always behind real
// tool calls in poll) so a spot-check never preempts user work.
const ROOT_CHALLENGE_GRACE_MS = 2_000;
const MAX_GRANTS = 16;
const MAX_WATCH_EVENTS = 100;
const MAX_RESULT_BYTES = 1_500_000;
const MAX_POLL_WAIT_MS = 25_000;
const DEFAULT_CALL_TIMEOUT_MS = 60_000;
const MODES = new Set(["read", "read+propose", "read+write"]);
// Unambiguous alphabet (no 0/O, 1/I/L) — codes get read aloud / retyped.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const APPROVAL_KEYS = ["approval", "approvedBy", "approval_token", "approvalToken", "actor"];

/** codeHash → { userId, expiresAt } (ephemeral, never persisted) */
const pairingCodes = new Map();
/** Recent code generations, so an authenticated caller cannot flood live-code churn. */
let pairingStarts = [];
/** deviceId → device record (serializable; token stored hashed only) */
const devices = new Map();
/** callId → { callId, deviceId, userId, tool, input, context, queuedAt, state, resolve } */
const calls = new Map();
/** deviceId → Set<wake fn> for long-poll waiters */
const pollWaiters = new Map();
/** recent failed claims {ts, ip} (guessing throttle, per-source + global) */
let failedClaims = [];
let hydratedFrom = null;
let callSeq = 0;

const nowMs = (now) => (typeof now === "number" && Number.isFinite(now) ? now : Date.now());
const iso = (ms) => new Date(ms).toISOString();
const fail = (status, code, error) => ({ ok: false, status, code, error });

export function sanitizeTier2Grants(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const g of raw.slice(0, MAX_GRANTS)) {
    if (!g || typeof g !== "object") continue;
    const id = typeof g.id === "string" ? g.id.slice(0, 80) : "";
    const name = typeof g.name === "string" ? g.name.slice(0, 200) : "";
    if (!id || !name || !MODES.has(g.mode)) continue;
    // Duplicate ids: first announcement wins. A second entry with the
    // same id but wider mode/exec must not shadow the first in
    // grant lookups (approvals, challenge, executor selection).
    if (seen.has(id)) continue;
    seen.add(id);
    const grant = { id, name, mode: g.mode, exec: g.exec === true };
    // Optional absolute root: only sent when the daemon chooses to
    // prove root-policy compliance (schools allowlist). Stored so the
    // cap verdict is auditable; never required on a personal instance.
    if (typeof g.root === "string" && g.root && g.root.length <= 500) grant.root = g.root;
    out.push(grant);
  }
  return out;
}

const PRINTER_KINDS = new Set(["klipper", "octoprint", "prusalink", "flashforge"]);
/** The printers a device says it looks after: names and sizes only, never an address or a code. */
export function sanitizePrinters(raw) {
  const out = [];
  for (const p of (Array.isArray(raw) ? raw : []).slice(0, 16)) {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !/^prn_[A-Za-z0-9]{1,40}$/.test(p.id) || !PRINTER_KINDS.has(p.kind) || out.some((x) => x.id === p.id)) continue;
    const bed = Array.isArray(p.bedMm) && p.bedMm.length === 3 && p.bedMm.every((n) => Number.isFinite(n) && n > 0 && n < 5000) ? [...p.bedMm] : null;
    out.push({
      id: p.id, kind: p.kind, name: String(p.name || "Printer").slice(0, 80), model: strOrNull(p.model, 80), bedMm: bed,
      materials: (Array.isArray(p.materials) ? p.materials : []).filter((m) => typeof m === "string" && m).slice(0, 24).map((m) => m.slice(0, 24)),
      canSlice: p.canSlice === true,
    });
  }
  return out;
}

function sanitizeWatchEvents(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const e of raw.slice(-MAX_WATCH_EVENTS)) {
    if (!e || typeof e !== "object" || Array.isArray(e)) continue;
    // Path/hash/kind only — no file content rides the watch channel.
    out.push({
      workspaceId: typeof e.workspaceId === "string" ? e.workspaceId.slice(0, 80) : null,
      path: typeof e.path === "string" ? e.path.slice(0, 500) : null,
      kind: typeof e.kind === "string" ? e.kind.slice(0, 40) : null,
      hash: typeof e.hash === "string" ? e.hash.slice(0, 128) : null,
      ts: typeof e.ts === "string" ? e.ts.slice(0, 40) : null,
    });
  }
  return out;
}

// ── Persistence (best-effort mirror into server STATE) ────────────────
function stateStore() {
  const s = globalThis._concordSTATE;
  return s && typeof s === "object" ? s : null;
}
const ROOT_CHECK_STATUSES = new Set([
  "pending", "pinned", "consistent", "reconfirmed", "root_changed",
  "policy_denied", "failed", "challenge_timeout",
]);
const sha256OrNull = (v) => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : null);
const strOrNull = (v, max) => (typeof v === "string" && v ? v.slice(0, max) : null);

/** Validate persisted root spot-check pins (untrusted snapshot input). */
export function sanitizeRootChecks(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, e] of Object.entries(raw).slice(0, MAX_GRANTS)) {
    if (!e || typeof e !== "object" || Array.isArray(e)) continue;
    const workspaceId = (typeof e.workspaceId === "string" && e.workspaceId ? e.workspaceId : key).slice(0, 80);
    if (!workspaceId) continue;
    out[workspaceId] = {
      workspaceId,
      pinnedRootHash: sha256OrNull(e.pinnedRootHash),
      pinnedAt: strOrNull(e.pinnedAt, 40),
      pendingRootHash: sha256OrNull(e.pendingRootHash),
      pendingRootPath: strOrNull(e.pendingRootPath, 500),
      rootChanged: e.rootChanged === true && Boolean(sha256OrNull(e.pendingRootHash)),
      changedAt: strOrNull(e.changedAt, 40),
      policyViolation: strOrNull(e.policyViolation, 60),
      lastRootHash: sha256OrNull(e.lastRootHash),
      rootPath: strOrNull(e.rootPath, 500),
      pathVerified: e.pathVerified === true,
      lastStatus: ROOT_CHECK_STATUSES.has(e.lastStatus) ? e.lastStatus : "pending",
      lastError: strOrNull(e.lastError, 120),
      lastAttemptAt: strOrNull(e.lastAttemptAt, 40),
      lastCheckedAt: strOrNull(e.lastCheckedAt, 40),
      checkCount: Number.isInteger(e.checkCount) && e.checkCount > 0 ? Math.min(e.checkCount, 1_000_000) : 0,
    };
  }
  return out;
}
const rootCheckEntries = (device) => Object.values(device.rootChecks || {});
export const deviceRootChanged = (device) => rootCheckEntries(device).some((e) => e.rootChanged);
export const deviceRootPolicyDenied = (device) => rootCheckEntries(device).some((e) => e.policyViolation);
/** Why tool calls to this device are blocked, or null. Policy outranks drift. */
function deviceBlock(device) {
  if (deviceRootPolicyDenied(device)) {
    return { code: "root_policy_denied", error: "A root spot-check found this device's signed workspace root violates institution root policy. Tool calls are blocked until a spot-check passes policy. Nothing was read, written, or run." };
  }
  if (deviceRootChanged(device)) {
    return { code: "root_changed", error: "A root spot-check found this device's workspace root changed since it was first pinned. Tool calls are blocked until you re-confirm the new root in Settings → Local files (or re-pair the device). Nothing was read, written, or run." };
  }
  return null;
}

/**
 * Validate one persisted device record. A snapshot is untrusted input
 * on the way back in: malformed records are dropped, tokenHash must be
 * sha256 hex or null (a plaintext token in a snapshot is refused, not
 * honoured), grants re-sanitized and re-capped to current policy, and
 * a revoked device stays revoked with a dead token.
 */
export function sanitizeDeviceRecord(rec) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  if (typeof rec.id !== "string" || !rec.id || typeof rec.userId !== "string" || !rec.userId) return null;
  const raw = typeof rec.publicKeyB64 === "string" ? Buffer.from(rec.publicKeyB64, "base64") : Buffer.alloc(0);
  if (raw.length !== 32) return null;
  const revoked = rec.revoked === true;
  const tokenHash = !revoked && typeof rec.tokenHash === "string" && /^[0-9a-f]{64}$/.test(rec.tokenHash)
    ? rec.tokenHash : null;
  if (!revoked && !tokenHash) return null; // live device without a hashed token cannot authenticate
  return {
    id: rec.id.slice(0, 80),
    userId: rec.userId,
    name: (typeof rec.name === "string" && rec.name ? rec.name : "Paired device").slice(0, 120),
    platform: (typeof rec.platform === "string" && rec.platform ? rec.platform : "unknown").slice(0, 60),
    publicKeyB64: raw.toString("base64"),
    tokenHash,
    grants: capGrants(sanitizeTier2Grants(rec.grants)).grants,
    printers: sanitizePrinters(rec.printers),
    paused: rec.paused === true,
    version: typeof rec.version === "string" ? rec.version.slice(0, 60) : null,
    watchEvents: sanitizeWatchEvents(rec.watchEvents),
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : null,
    lastSeen: typeof rec.lastSeen === "string" ? rec.lastSeen : null,
    revoked,
    revokedAt: typeof rec.revokedAt === "string" ? rec.revokedAt : null,
    rootChecks: sanitizeRootChecks(rec.rootChecks),
  };
}

/** Serializable snapshot of the registry (hashed tokens only). */
export function serializeDevices() {
  return [...devices.values()].map((d) => ({
    ...d,
    grants: d.grants.map((g) => ({ ...g })),
    rootChecks: Object.fromEntries(Object.entries(d.rootChecks || {}).map(([k, e]) => [k, { ...e }])),
  }));
}

/** Load persisted records (validated); returns how many landed. */
export function hydrateDevices(records) {
  let landed = 0;
  for (const rec of Array.isArray(records) ? records : []) {
    const clean = sanitizeDeviceRecord(rec);
    if (clean && !devices.has(clean.id)) { devices.set(clean.id, clean); landed += 1; }
  }
  return landed;
}

function hydrate() {
  const s = stateStore();
  if (!s || !Array.isArray(s.concordLocalDevices)) return;
  if (hydratedFrom === s.concordLocalDevices) return;
  hydratedFrom = s.concordLocalDevices;
  hydrateDevices(s.concordLocalDevices);
}
function persist() {
  const s = stateStore();
  if (!s) return;
  try {
    s.concordLocalDevices = serializeDevices();
    hydratedFrom = s.concordLocalDevices;
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      globalThis._concordSaveStateDebounced();
    }
  } catch { /* best effort — in-memory registry stays authoritative */ }
}

// ── Pairing ───────────────────────────────────────────────────────────
function newPairingCode() {
  const pick = () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return `${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}
const codeHash = (code) => sha256Hex(String(code).toUpperCase().replace(/[^A-Z0-9]/g, ""));

export function startPairing({ userId, now } = {}) {
  if (!userId) return fail(401, "auth_required", "Sign in to pair a device.");
  if (!effectivePolicy().pairingAllowed) {
    return fail(403, "pairing_disabled_by_policy", "Institution policy disables Concord Local pairing on this instance. Ask your admin.");
  }
  const t = nowMs(now);
  pairingStarts = pairingStarts.filter((entry) => t - entry.at < 60_000);
  const fromUser = pairingStarts.filter((entry) => entry.userId === String(userId)).length;
  if (fromUser >= PAIR_START_LIMIT) {
    return fail(429, "pairing_rate_limited", "Too many pairing codes were created. Wait a minute and try again.");
  }
  pairingStarts.push({ userId: String(userId), at: t });
  for (const [h, rec] of pairingCodes) if (rec.expiresAt <= t) pairingCodes.delete(h);
  // One live code per user: minting a new code invalidates earlier ones,
  // so code flooding cannot widen the brute-force surface.
  for (const [h, rec] of pairingCodes) {
    if (rec.userId === String(userId)) pairingCodes.delete(h);
  }
  let code = newPairingCode();
  while (pairingCodes.has(codeHash(code))) code = newPairingCode();
  const expiresAt = t + PAIR_TTL_MS;
  pairingCodes.set(codeHash(code), { userId: String(userId), expiresAt });
  return { ok: true, code, expiresAt: iso(expiresAt) };
}

export function claimPairing({ code, deviceName, platform, publicKeyB64, now, ip } = {}) {
  const t = nowMs(now);
  failedClaims = failedClaims.filter((f) => t - f.ts < 60_000);
  // Per-source throttle (30/min) so one attacker cannot lock out every
  // legitimate pairing, plus a high global ceiling (300/min) against
  // distributed guessing. Callers without an ip share the "unknown" bucket.
  const source = typeof ip === "string" && ip ? ip : "unknown";
  const fromSource = failedClaims.filter((f) => f.ip === source).length;
  if (fromSource >= 30 || failedClaims.length >= 300) {
    return fail(429, "too_many_attempts", "Too many failed pairing attempts. Wait a minute and try again.");
  }
  const reject = (status, errCode, error) => { failedClaims.push({ ts: t, ip: source }); return fail(status, errCode, error); };

  const raw = typeof publicKeyB64 === "string" ? Buffer.from(publicKeyB64, "base64") : Buffer.alloc(0);
  if (raw.length !== 32) {
    return reject(400, "invalid_public_key", "publicKeyB64 must be the base64 of a raw 32-byte Ed25519 public key.");
  }
  const hash = typeof code === "string" ? codeHash(code) : "";
  const rec = hash ? pairingCodes.get(hash) : undefined;
  if (!rec) return reject(404, "invalid_pairing_code", "That pairing code is not valid. Generate a new one in Concord and try again.");
  // Single-use: the code dies on first claim attempt against it, win or lose on expiry.
  pairingCodes.delete(hash);
  // Policy may have tightened since the code was issued — recheck.
  if (!effectivePolicy().pairingAllowed) {
    return reject(403, "pairing_disabled_by_policy", "Institution policy disables Concord Local pairing on this instance. Ask your admin.");
  }
  if (rec.expiresAt <= t) {
    return reject(410, "pairing_expired", "That pairing code expired. Generate a new one in Concord and try again.");
  }

  hydrate();
  const deviceId = `dev_${crypto.randomBytes(12).toString("hex")}`;
  const deviceToken = `cld_${crypto.randomBytes(32).toString("base64url")}`;
  const device = {
    id: deviceId,
    userId: rec.userId,
    name: (typeof deviceName === "string" && deviceName.trim() ? deviceName.trim() : "Paired device").slice(0, 120),
    platform: (typeof platform === "string" && platform.trim() ? platform.trim() : "unknown").slice(0, 60),
    publicKeyB64: raw.toString("base64"),
    tokenHash: sha256Hex(deviceToken),
    grants: [],
    printers: [],
    paused: false,
    version: null,
    watchEvents: [],
    createdAt: iso(t),
    lastSeen: null,
    revoked: false,
    revokedAt: null,
    rootChecks: {},
  };
  devices.set(deviceId, device);
  persist();
  // Daemon pins policy + approval-signing public keys from here (and
  // refreshes both on heartbeat). Additive: old daemons ignore them.
  return { ok: true, deviceId, deviceToken, userId: rec.userId, policy: effectivePolicy(), serverPublicKeys: approvalPublicKeys(), approvalPublicKeyB64: approvalPublicKeyB64(), rootChallenge: { tool: ROOT_CHALLENGE_TOOL, queuedOn: "first-heartbeat" } };
}

// ── Device auth ───────────────────────────────────────────────────────
export function authenticateDevice({ deviceId, deviceToken } = {}) {
  hydrate();
  if (!deviceId || !deviceToken) return null;
  const device = devices.get(String(deviceId));
  if (!device || device.revoked || !device.tokenHash) return null;
  const presented = Buffer.from(sha256Hex(String(deviceToken)), "hex");
  const stored = Buffer.from(device.tokenHash, "hex");
  if (presented.length !== stored.length || !crypto.timingSafeEqual(presented, stored)) return null;
  return device;
}
const deviceAuthFail = () => fail(401, "device_auth_failed", "Device authentication failed. Re-pair this device in Concord.");

/** Internal lookup for sibling concord-local modules (approvals). */
export function getDevice(deviceId) {
  hydrate();
  return devices.get(String(deviceId || "")) || null;
}

function isOnline(device, t) {
  return !device.revoked && device.lastSeen != null && t - Date.parse(device.lastSeen) <= ONLINE_WINDOW_MS;
}
function hasExecGrant(device) {
  return device.grants.some((g) => g.exec === true);
}

// ── Daemon channel ────────────────────────────────────────────────────
export function heartbeat({ deviceId, deviceToken, grants, printers, paused, version, watchEvents, now } = {}) {
  const device = authenticateDevice({ deviceId, deviceToken });
  if (!device) return deviceAuthFail();
  const t = nowMs(now);
  const policy = effectivePolicy();
  const capped = capGrants(sanitizeTier2Grants(grants), policy);
  device.grants = capped.grants;
  device.printers = policy.printersAllowed === false ? [] : sanitizePrinters(printers);
  device.paused = paused === true;
  device.version = typeof version === "string" ? version.slice(0, 60) : null;
  if (watchEvents !== undefined) {
    device.watchEvents = sanitizeWatchEvents(watchEvents);
    // Watch -> lens invalidation: validated against THIS device's
    // policy-capped announced grants, so a device cannot invalidate
    // workspaces it never announced (watch spoofing drops silently).
    ingestWatchEvents({
      userId: device.userId, deviceId: device.id,
      grants: device.grants, watchEvents, now: t,
    });
  }
  device.lastSeen = iso(t);
  // Root spot-checks: first heartbeat after pairing, new workspace, or
  // interval elapsed. Queued behind real calls with a dispatch grace;
  // a paused device is challenged on its next unpaused heartbeat.
  let rootChallengesQueued = 0;
  if (!device.paused) {
    for (const grant of device.grants) {
      const entry = (device.rootChecks || {})[grant.id];
      const lastAttempt = entry?.lastAttemptAt ? Date.parse(entry.lastAttemptAt) : NaN;
      if (!entry || !Number.isFinite(lastAttempt) || t - lastAttempt >= ROOT_CHALLENGE_INTERVAL_MS) {
        if (queueRootChallenge(device, grant.id, { reason: entry ? "interval" : "first-seen", now: t })) rootChallengesQueued += 1;
      }
    }
  }
  persist();
  const queued = [...calls.values()].filter((c) => c.deviceId === device.id && c.state === "queued").length;
  return { ok: true, serverTime: iso(t), queued, rootChallengesQueued, rootChanged: deviceRootChanged(device), policy, policyViolations: capped.violations, serverPublicKeys: approvalPublicKeys(), approvalPublicKeyB64: approvalPublicKeyB64() };
}

function wakePollers(deviceId) {
  const waiters = pollWaiters.get(deviceId);
  if (!waiters) return;
  pollWaiters.delete(deviceId);
  for (const wake of waiters) wake();
}

function nextQueuedCall(deviceId) {
  // Real tool calls first; spot-checks dispatch only when idle and past
  // their grace, so they never preempt or delay user work.
  let dueChallenge = null;
  for (const c of calls.values()) {
    if (c.deviceId !== deviceId || c.state !== "queued") continue;
    if (c.tool !== ROOT_CHALLENGE_TOOL) return c;
    if (!dueChallenge && (c.dispatchAfter ?? 0) <= Date.now()) dueChallenge = c;
  }
  return dueChallenge;
}
function nextChallengeDispatchAt(deviceId) {
  let at = Infinity;
  for (const c of calls.values()) {
    if (c.deviceId === deviceId && c.state === "queued" && c.tool === ROOT_CHALLENGE_TOOL) {
      at = Math.min(at, c.dispatchAfter ?? 0);
    }
  }
  return at;
}

export async function poll({ deviceId, deviceToken, waitMs, now } = {}) {
  const device = authenticateDevice({ deviceId, deviceToken });
  if (!device) return deviceAuthFail();
  device.lastSeen = iso(nowMs(now));
  const wait = Math.min(Math.max(Number(waitMs) || 0, 0), MAX_POLL_WAIT_MS);
  const deadline = Date.now() + wait;
  for (;;) {
    if (device.revoked) return deviceAuthFail();
    const call = nextQueuedCall(device.id);
    if (call) {
      call.state = "dispatched";
      return {
        ok: true,
        call: {
          // Pinned daemon protocol: `id` (callId kept as alias).
          id: call.callId, callId: call.callId, tool: call.tool, input: call.input,
          context: call.context, queuedAt: call.queuedAt,
          expiresAt: call.expiresAt ?? null,
        },
      };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: true, call: null };
    // Wake in time to dispatch a grace-delayed spot-check too.
    const sleepMs = Math.max(1, Math.min(remaining, nextChallengeDispatchAt(device.id) - Date.now()));
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, sleepMs);
      const wake = () => { clearTimeout(timer); resolve(); };
      if (!pollWaiters.has(device.id)) pollWaiters.set(device.id, new Set());
      pollWaiters.get(device.id).add(wake);
    });
  }
}

// ── Receipts ──────────────────────────────────────────────────────────
/**
 * Verify a device-signed receipt against the registered public key.
 * Returns { valid, reason, digest } — digest is over the canonical
 * body (signature block excluded), re-derived here, never trusted.
 */
export function verifyDeviceReceipt(receipt, device, { tool, callId } = {}) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    return { valid: false, reason: "malformed_receipt", digest: null };
  }
  if (receipt.receiptSchema !== TIER2_RECEIPT_SCHEMA) {
    return { valid: false, reason: "unsupported_receipt_schema", digest: null };
  }
  const { signature: block, ...body } = receipt;
  let canonical;
  try { canonical = canonicalJson(body); } catch {
    return { valid: false, reason: "malformed_receipt", digest: null };
  }
  const digest = sha256Hex(canonical);
  if (!block || typeof block !== "object" || Array.isArray(block)) {
    return { valid: false, reason: "missing_signature", digest };
  }
  if (block.alg && block.alg !== "Ed25519") return { valid: false, reason: "unsupported_alg", digest };
  if (block.canon && block.canon !== "sorted-json-v1") return { valid: false, reason: "unsupported_canon", digest };
  if (typeof block.digest !== "string" || block.digest !== digest) {
    return { valid: false, reason: "digest_mismatch", digest };
  }
  if (tool && typeof body.tool === "string" && body.tool !== tool) {
    return { valid: false, reason: "tool_mismatch", digest };
  }
  if (callId && typeof body.callId === "string" && body.callId !== callId) {
    return { valid: false, reason: "call_mismatch", digest };
  }
  const raw = Buffer.from(device.publicKeyB64 || "", "base64");
  if (raw.length !== 32) return { valid: false, reason: "device_key_missing", digest };
  if (typeof block.keyId === "string" && block.keyId && block.keyId !== keyIdForRawPublic(raw)) {
    return { valid: false, reason: "unknown_key", digest };
  }
  if (typeof block.signature !== "string" || !block.signature) {
    return { valid: false, reason: "unsigned", digest };
  }
  try {
    const ok = crypto.verify(null, Buffer.from(canonical, "utf8"), publicKeyFromRaw(raw), Buffer.from(block.signature, "base64"));
    if (!ok) return { valid: false, reason: "bad_signature", digest };
  } catch {
    return { valid: false, reason: "bad_signature", digest };
  }
  return { valid: true, reason: null, digest };
}

function serverReceiptFor(device, { userId, tool, callId, receipt, verdict }) {
  const body = receipt && typeof receipt === "object" && !Array.isArray(receipt) ? receipt : {};
  return countersignCustody({
    receiptSchema: "concord-local-tier2-server-receipt/1",
    tier: 2,
    tool,
    callId,
    deviceId: device.id,
    deviceName: device.name,
    op: body.op ?? null,
    workspaceName: body.workspaceName ?? null,
    mode: body.mode ?? null,
    path: body.path ?? null,
    ok: body.ok === true,
    code: body.code ?? null,
    beforeFingerprint: body.beforeFingerprint ?? null,
    afterFingerprint: body.afterFingerprint ?? null,
    exitCode: typeof body.exitCode === "number" ? body.exitCode : null,
    deviceReceiptDigest: verdict.digest,
    deviceSignatureValid: verdict.valid,
    deviceReceiptDropReason: verdict.valid ? null : verdict.reason,
    attestedBy: "device",
    serverStatement: verdict.valid
      ? "Concord did not run this operation. It ran on the user's paired device under their local grants; the device signed the receipt with its registered key and Concord verified that signature and signed what it received."
      : "Concord did not run this operation. The paired device returned a result whose receipt did not verify against its registered key, so the receipt was dropped and labelled; Concord signed only that it received this claim.",
    userId: userId ? String(userId) : null,
  });
}

function annotateResult(result, { device, userId, tool, callId }) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { ok: false, tool, code: "io_error", error: "The paired device returned a malformed result." };
  }
  let bytes = 0;
  try { bytes = JSON.stringify(result).length; } catch { bytes = Infinity; }
  if (bytes > MAX_RESULT_BYTES) {
    return { ok: false, tool, code: "too_large", error: "The paired device result exceeded the size cap and was dropped." };
  }
  const out = { ...result };
  // Daemon refusals speak {errorCode, message}; agents/chat read
  // {code, error}. Normalize so a refusal's real reason (paused,
  // policy_forbidden, exec_not_allowed…) reaches the user/model
  // instead of a generic failure.
  if (out.ok !== true) {
    if (!out.code && typeof out.errorCode === "string") out.code = out.errorCode;
    if (!out.error && typeof out.message === "string") out.error = out.message;
  }
  if (out.receipt !== undefined && out.receipt !== null) {
    const verdict = verifyDeviceReceipt(out.receipt, device, { tool, callId });
    out.serverReceipt = serverReceiptFor(device, { userId, tool, callId, receipt: out.receipt, verdict });
    if (verdict.valid) {
      out.receipt = {
        ...out.receipt,
        execution: "DEVICE_EXECUTED",
        device: { attestedBy: "device", runner: "companion", deviceId: device.id, label: "ran on your device, signed by it" },
        signatureValid: true,
      };
    } else {
      // Forged/invalid receipt: dropped + labelled, result still stands.
      out.receipt = null;
      out.receiptDropped = {
        reason: verdict.reason,
        label: `device receipt dropped (${verdict.reason}): it did not verify against the paired device's registered key`,
      };
    }
  }
  return out;
}

export function submitResult({ deviceId, deviceToken, callId, result, now } = {}) {
  const device = authenticateDevice({ deviceId, deviceToken });
  if (!device) return deviceAuthFail();
  device.lastSeen = iso(nowMs(now));
  const call = calls.get(String(callId || ""));
  if (!call || call.deviceId !== device.id) {
    return fail(404, "unknown_call", "No such pending call for this device (it may have timed out or been revoked).");
  }
  calls.delete(call.callId);
  if (call.tool === ROOT_CHALLENGE_TOOL && call.challenge) {
    const verdict = processChallengeResult(device, call, result, nowMs(now));
    call.resolve(verdict);
    return {
      ok: true,
      receiptStatus: verdict.status.startsWith("receipt_") ? "dropped" : "verified",
      rootCheck: verdict,
    };
  }
  const annotated = annotateResult(result, { device, userId: call.userId, tool: call.tool, callId: call.callId });
  call.resolve(annotated);
  return {
    ok: true,
    receiptStatus: annotated.receipt ? "verified" : annotated.receiptDropped ? "dropped" : "none",
  };
}

// ── Root spot-checks (local.challenge) ────────────────────────────────
function ensureRootCheck(device, workspaceId) {
  if (!device.rootChecks || typeof device.rootChecks !== "object") device.rootChecks = {};
  if (!device.rootChecks[workspaceId]) {
    device.rootChecks[workspaceId] = {
      workspaceId, pinnedRootHash: null, pinnedAt: null,
      pendingRootHash: null, pendingRootPath: null, rootChanged: false,
      changedAt: null, policyViolation: null, lastRootHash: null,
      rootPath: null, pathVerified: false, lastStatus: "pending",
      lastError: null, lastAttemptAt: null, lastCheckedAt: null, checkCount: 0,
    };
  }
  return device.rootChecks[workspaceId];
}

function pendingChallenge(deviceId, workspaceId) {
  for (const c of calls.values()) {
    if (c.deviceId === deviceId && c.tool === ROOT_CHALLENGE_TOOL
      && c.challenge?.workspaceId === workspaceId && c.state !== "done") return c;
  }
  return null;
}

/**
 * Queue one spot-check (or expedite the pending one for that workspace).
 * Returns the call record, or null when the device is revoked. The
 * promise resolves with the verdict; auto challenges nobody awaits.
 */
function queueRootChallenge(device, workspaceId, { reason = "on-demand", now, dispatchDelayMs = ROOT_CHALLENGE_GRACE_MS } = {}) {
  if (!device || device.revoked || !workspaceId) return null;
  const t = nowMs(now);
  const existing = pendingChallenge(device.id, workspaceId);
  if (existing) {
    if (dispatchDelayMs === 0 && (existing.dispatchAfter ?? 0) > Date.now()) {
      existing.dispatchAfter = Date.now();
      wakePollers(device.id);
    }
    return existing;
  }
  const entry = ensureRootCheck(device, workspaceId);
  entry.lastAttemptAt = iso(t);
  const nonce = crypto.randomBytes(32).toString("hex");
  const callId = `t2_${++callSeq}_${crypto.randomBytes(6).toString("hex")}`;
  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  let settled = false;
  const timer = setTimeout(() => {
    calls.delete(callId);
    const verdict = {
      ok: false, tool: ROOT_CHALLENGE_TOOL, status: "challenge_timeout",
      code: "challenge_timeout", workspaceId, rootHash: null,
      pathVerified: false, pathLabel: "unverified-path",
      rootChanged: entry.rootChanged, policyViolation: entry.policyViolation,
      label: "root spot-check timed out; the pin was not updated",
      error: "The paired device did not answer the root spot-check in time.",
    };
    if (!entry.rootChanged && !entry.policyViolation) {
      entry.lastStatus = "challenge_timeout";
      entry.lastError = "challenge_timeout";
    }
    persist();
    done(verdict);
  }, ROOT_CHALLENGE_TTL_MS);
  timer.unref?.();
  const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolvePromise(r); } };
  const call = {
    callId, deviceId: device.id, userId: device.userId, tool: ROOT_CHALLENGE_TOOL,
    input: { nonce, workspaceId },
    context: { kind: "root_challenge", reason },
    challenge: { nonce, workspaceId, reason },
    dispatchAfter: Date.now() + Math.max(0, dispatchDelayMs),
    queuedAt: iso(t), expiresAt: iso(t + ROOT_CHALLENGE_TTL_MS),
    state: "queued", resolve: done, promise,
  };
  calls.set(callId, call);
  wakePollers(device.id);
  return call;
}

/** Signed field from flat receipt or nested `challenge`; conflict → sentinel. */
function signedField(receipt, field) {
  const values = [receipt?.[field], receipt?.challenge?.[field]]
    .filter((v) => v !== undefined && v !== null);
  if (values.length > 1 && values.some((v) => v !== values[0])) return { conflict: true };
  return { value: values[0] ?? null };
}

/**
 * Verify + record one spot-check answer. Never updates the pin on a
 * failed verification (bad nonce/signature/binding proves nothing about
 * the root and must not let a forged answer DoS or repoint the pin).
 */
function processChallengeResult(device, call, result, t) {
  const { nonce, workspaceId } = call.challenge;
  const entry = ensureRootCheck(device, workspaceId);
  entry.lastAttemptAt = iso(t);
  const verdict = (ok, status, extra = {}) => ({
    ok, tool: ROOT_CHALLENGE_TOOL, status, code: ok ? null : status,
    workspaceId, rootHash: extra.rootHash ?? null,
    pathVerified: extra.pathVerified === true,
    pathLabel: extra.pathVerified ? "verified-path" : "unverified-path",
    rootChanged: entry.rootChanged, policyViolation: entry.policyViolation,
    label: extra.label || status, ...(extra.error ? { error: extra.error } : {}),
  });
  const failed = (status, error) => {
    if (!entry.rootChanged && !entry.policyViolation) entry.lastStatus = "failed";
    entry.lastError = status;
    persist();
    return verdict(false, status, { error, label: `root spot-check failed (${status}); pin unchanged` });
  };

  if (!result || typeof result !== "object" || Array.isArray(result) || result.ok === false) {
    return failed("challenge_refused", "The paired device refused or malformed the root spot-check.");
  }
  if (result.workspaceId !== workspaceId) {
    return failed("workspace_mismatch", "Root spot-check answered for a different workspace.");
  }
  const nonceOk = typeof result.nonce === "string" && result.nonce.length === nonce.length
    && crypto.timingSafeEqual(Buffer.from(result.nonce), Buffer.from(nonce));
  if (!nonceOk) return failed("nonce_mismatch", "Root spot-check nonce did not echo the issued nonce (stale or replayed answer).");
  if (typeof result.rootHash !== "string" || !/^[0-9a-f]{64}$/.test(result.rootHash)) {
    return failed("invalid_root_hash", "Root spot-check rootHash must be sha256 hex of the grant root realpath.");
  }
  const receipt = result.receipt;
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    return failed("receipt_missing", "Root spot-check requires a device-signed receipt binding the answer.");
  }
  const sigVerdict = verifyDeviceReceipt(receipt, device, { tool: ROOT_CHALLENGE_TOOL, callId: call.callId });
  if (!sigVerdict.valid) {
    return failed(`receipt_${sigVerdict.reason}`, "Root spot-check receipt did not verify against the paired device's registered key.");
  }
  // The signature must bind THIS answer, not just some device act:
  // tool/callId/workspaceId/nonce/rootHash (+ rootPath when sent) in the
  // signed body, flat or nested under `challenge`.
  const sNonce = signedField(receipt, "nonce");
  const sHash = signedField(receipt, "rootHash");
  const sPath = signedField(receipt, "rootPath");
  const sWs = signedField(receipt, "workspaceId");
  const expectedArgsHash = sha256Hex(canonicalJson({
    tool: ROOT_CHALLENGE_TOOL, input: { nonce, workspaceId },
  }));
  if (receipt.tool !== ROOT_CHALLENGE_TOOL || receipt.callId !== call.callId
    || (receipt.deviceId != null && receipt.deviceId !== device.id)
    || sWs.conflict || sWs.value !== workspaceId
    || sNonce.conflict || sNonce.value !== nonce
    || sHash.conflict || sHash.value !== result.rootHash
    || sPath.conflict
    || (receipt.argsHash != null && receipt.argsHash !== expectedArgsHash)) {
    return failed("receipt_unbound", "Root spot-check receipt signature does not bind this nonce/workspace/rootHash.");
  }
  if (typeof sPath.value === "string" && sPath.value.length > 500) {
    return failed("root_path_too_long", "Signed rootPath exceeds 500 chars; refusing rather than truncating it into a different path for policy evaluation.");
  }
  const signedPath = typeof sPath.value === "string" && sPath.value ? sPath.value : null;
  if (result.rootPath != null && result.rootPath !== signedPath) {
    return failed("root_path_unbound", "Root path was sent unsigned or disagrees with the signed statement; it cannot be policy-checked.");
  }
  let pathVerified = false;
  if (signedPath) {
    if (sha256Hex(signedPath) !== result.rootHash) {
      return failed("root_hash_path_mismatch", "Signed rootPath does not hash to the signed rootHash.");
    }
    pathVerified = true;
  }

  // Verified answer: record it, evaluate policy only on a signed path.
  entry.checkCount += 1;
  entry.lastCheckedAt = iso(t);
  entry.lastRootHash = result.rootHash;
  entry.lastError = null;
  const policy = effectivePolicy();
  const grant = device.grants.find((g) => g.id === workspaceId);
  // Policy is evaluated ONLY on a signed path. A hash cannot evaluate
  // allow/deny, and the agreed daemon shape withholds the path for
  // privacy — absence is labelled unverified-path, never silently
  // treated as policy compliance (see header residual).
  const violation = signedPath
    ? rootViolation({ root: signedPath, name: grant?.name ?? "" }, policy)
    : null;
  if (violation) {
    entry.policyViolation = violation;
    entry.lastStatus = "policy_denied";
    entry.pendingRootHash = result.rootHash;
    entry.pendingRootPath = signedPath;
    device.grants = device.grants.filter((g) => g.id !== workspaceId);
    persist();
    return verdict(false, "policy_denied", {
      rootHash: result.rootHash, pathVerified,
      label: `signed root path violates institution root policy (${violation}); grant dropped, device blocked`,
      error: "Workspace root violates institution root policy.",
    });
  }
  if (entry.policyViolation && !signedPath) {
    // A hash-only answer never evaluated root policy, so it cannot
    // clear a policy denial or pin the denied root. Only a signed,
    // policy-compliant path heals this (see healed path above).
    entry.lastStatus = "policy_denied";
    persist();
    return verdict(false, "policy_denied", {
      rootHash: result.rootHash, pathVerified: false,
      label: "hash-only spot-check cannot clear a root-policy denial (unverified-path: policy not evaluated); device stays blocked",
      error: "Workspace root policy denial stands until a signed root path passes policy.",
    });
  }
  entry.policyViolation = null;
  entry.rootPath = signedPath;
  entry.pathVerified = pathVerified;
  if (!entry.pinnedRootHash) {
    entry.pinnedRootHash = result.rootHash;
    entry.pinnedAt = iso(t);
    entry.lastStatus = "pinned";
    persist();
    return verdict(true, "pinned", {
      rootHash: result.rootHash, pathVerified,
      label: pathVerified
        ? "root pinned first-seen; signed path policy-checked"
        : "root pinned first-seen (unverified-path: pinning detects later change, it does not prove the path or evaluate root policy)",
    });
  }
  if (entry.pinnedRootHash === result.rootHash && !entry.rootChanged) {
    entry.lastStatus = "consistent";
    persist();
    return verdict(true, "consistent", {
      rootHash: result.rootHash, pathVerified,
      label: pathVerified ? "root consistent with pin; signed path policy-checked" : "root consistent with pin (unverified-path: root policy not evaluated)",
    });
  }
  // Different from the pin (or still flagged awaiting re-confirmation):
  // flag, keep the old pin, block until owner re-confirms or re-pairs.
  entry.rootChanged = true;
  entry.pendingRootHash = result.rootHash;
  entry.pendingRootPath = signedPath;
  entry.changedAt = entry.changedAt || iso(t);
  entry.lastStatus = "root_changed";
  persist();
  return verdict(false, "root_changed", {
    rootHash: result.rootHash, pathVerified,
    label: "workspace root changed since first pin; device flagged and blocked until owner re-confirms or re-pairs",
    error: "Workspace root changed since it was first pinned.",
  });
}

/**
 * Owner on-demand spot-check: one workspace, or every grant when
 * workspaceId is omitted. Expedites a pending auto challenge instead of
 * queueing a second nonce for the same workspace.
 */
export async function challengeDevice({ userId, deviceId, workspaceId, timeoutMs = 15_000, now } = {}) {
  if (!userId) return fail(401, "auth_required", "Sign in to spot-check a device.");
  hydrate();
  const device = devices.get(String(deviceId || ""));
  if (!device || device.userId !== String(userId) || device.revoked) {
    return fail(404, "device_not_found", "No such paired device.");
  }
  const t = nowMs(now);
  if (!isOnline(device, t)) return fail(409, "device_offline", "That device is offline; the spot-check was not queued.");
  if (device.paused) return fail(409, "device_paused", "That device is paused; resume it before a root spot-check.");
  const targets = workspaceId
    ? device.grants.filter((g) => g.id === String(workspaceId)).map((g) => g.id)
    : device.grants.map((g) => g.id);
  if (workspaceId && targets.length === 0) return fail(404, "workspace_not_found", "No such workspace grant on that device.");
  if (targets.length === 0) return fail(409, "no_grants", "That device has announced no workspace grants to spot-check.");
  const wait = Math.min(Math.max(Number(timeoutMs) || 15_000, 100), 60_000);
  const results = await Promise.all(targets.map(async (wsId) => {
    const call = queueRootChallenge(device, wsId, { reason: "on-demand", now: t, dispatchDelayMs: 0 });
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({
        ok: false, tool: ROOT_CHALLENGE_TOOL, status: "challenge_timeout",
        code: "challenge_timeout", workspaceId: wsId, rootHash: null,
        pathVerified: false, pathLabel: "unverified-path",
        rootChanged: deviceRootChanged(device), policyViolation: null,
        label: "root spot-check still pending; a late answer will still be recorded",
        error: "The paired device did not answer the root spot-check in time.",
      }), wait);
      timer.unref?.();
    });
    const out = await Promise.race([call.promise, timeout]);
    clearTimeout(timer);
    return out;
  }));
  persist();
  return { ok: true, device: publicDevice(device, Date.now()), results };
}

/**
 * Owner re-confirmation: accept the pending (changed) root as the new
 * pin. Clears rootChanged only — a policy denial is never cleared here,
 * it clears when a later spot-check passes policy. Re-pairing (a fresh
 * device record) is the other way out.
 */
export function reconfirmRoot({ userId, deviceId, workspaceId, confirm, now } = {}) {
  if (!userId) return fail(401, "auth_required", "Sign in to re-confirm a device root.");
  if (confirm !== true) return fail(400, "confirm_required", "Re-confirming a changed root requires { confirm: true }.");
  hydrate();
  const device = devices.get(String(deviceId || ""));
  if (!device || device.userId !== String(userId) || device.revoked) {
    return fail(404, "device_not_found", "No such paired device.");
  }
  const t = nowMs(now);
  const targets = rootCheckEntries(device)
    .filter((e) => e.rootChanged && e.pendingRootHash
      && (!workspaceId || e.workspaceId === String(workspaceId)));
  if (targets.length === 0) {
    return fail(409, "no_root_change", "That device has no changed root awaiting re-confirmation.");
  }
  for (const entry of targets) {
    entry.pinnedRootHash = entry.pendingRootHash;
    entry.pinnedAt = iso(t);
    entry.rootPath = entry.pendingRootPath;
    entry.pathVerified = Boolean(entry.pendingRootPath);
    entry.pendingRootHash = null;
    entry.pendingRootPath = null;
    entry.rootChanged = false;
    entry.changedAt = null;
    entry.lastStatus = entry.policyViolation ? "policy_denied" : "reconfirmed";
    entry.lastCheckedAt = iso(t);
  }
  persist();
  return {
    ok: true,
    reconfirmed: targets.map((e) => e.workspaceId),
    device: publicDevice(device, t),
  };
}

// ── User-facing device list / revoke ──────────────────────────────────
function publicDevice(device, t) {
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    lastSeen: device.lastSeen,
    online: isOnline(device, t),
    paused: device.paused === true,
    grants: device.grants.map((g) => ({ ...g })),
    revoked: device.revoked === true,
    version: device.version ?? null,
    createdAt: device.createdAt,
    // Root spot-check surface: flagged change / policy denial + per-
    // workspace pins. rootPath appears only when the daemon sent it in
    // a signed statement; pathVerified=false means "unverified-path".
    rootChanged: deviceRootChanged(device),
    rootPolicyDenied: deviceRootPolicyDenied(device),
    rootChecks: rootCheckEntries(device).map((e) => ({ ...e })),
  };
}

export function listDevices({ userId, now } = {}) {
  if (!userId) return fail(401, "auth_required", "Sign in to list paired devices.");
  hydrate();
  const t = nowMs(now);
  return {
    ok: true,
    devices: [...devices.values()]
      .filter((d) => d.userId === String(userId))
      .map((d) => publicDevice(d, t)),
  };
}

export function revokeDevice({ userId, deviceId, now } = {}) {
  if (!userId) return fail(401, "auth_required", "Sign in to revoke a device.");
  hydrate();
  const device = devices.get(String(deviceId || ""));
  // Existence is never leaked across users: someone else's device is a 404.
  if (!device || device.userId !== String(userId)) {
    return fail(404, "device_not_found", "No such paired device.");
  }
  const t = nowMs(now);
  device.revoked = true;
  device.revokedAt = iso(t);
  device.tokenHash = null; // token is dead from this line on
  for (const call of [...calls.values()]) {
    if (call.deviceId !== device.id) continue;
    calls.delete(call.callId);
    call.resolve({
      ok: false, tool: call.tool, code: "device_revoked",
      error: "The paired device was revoked before it answered. No result was produced.",
    });
  }
  wakePollers(device.id);
  persist();
  return { ok: true, device: publicDevice(device, t) };
}

// ── Executor (agents domain seam, mirrors Tier 1 executorForUser) ─────
export function tier2StatusForUser(userId, { now } = {}) {
  hydrate();
  const t = nowMs(now);
  const mine = [...devices.values()].filter((d) => d.userId === String(userId) && !d.revoked);
  const online = mine.filter((d) => isOnline(d, t));
  const usable = online.filter((d) => !d.paused);
  const clean = usable.filter((d) => !deviceBlock(d));
  return {
    paired: mine.length > 0,
    online: online.length > 0,
    paused: online.length > 0 && usable.length === 0,
    connected: clean.length > 0,
    execConnected: clean.some(hasExecGrant),
    rootChanged: mine.some(deviceRootChanged),
    rootPolicyDenied: mine.some(deviceRootPolicyDenied),
    devices: mine.map((d) => publicDevice(d, t)),
  };
}
export function tier2ConnectedForUser(userId, opts) {
  return tier2StatusForUser(userId, opts).connected;
}
export function tier2ExecConnectedForUser(userId, opts) {
  return tier2StatusForUser(userId, opts).execConnected;
}

function pickDevice(userId, tool, t, { includeBlocked = false, deviceId = null, workspaceId = null } = {}) {
  let usable = [...devices.values()].filter(
    (d) => d.userId === String(userId) && !d.revoked && !d.paused && isOnline(d, t),
  );
  // Scoped routing (lens workspace bindings): a bound call goes to its
  // exact device+grant or nowhere — never the first usable device.
  if (deviceId) usable = usable.filter((d) => d.id === String(deviceId));
  if (workspaceId) usable = usable.filter((d) => d.grants.some((g) => g.id === String(workspaceId)));
  if (tool === "code_execute") {
    usable = usable.filter((d) => workspaceId
      ? d.grants.some((g) => g.id === String(workspaceId) && g.exec === true)
      : hasExecGrant(d));
  }
  // Clean devices first; a blocked device is picked only so execute()
  // can refuse with the real root_changed/policy reason.
  usable.sort((a, b) => Number(Boolean(deviceBlock(a))) - Number(Boolean(deviceBlock(b))));
  if (!includeBlocked) usable = usable.filter((d) => !deviceBlock(d));
  return usable[0] || null;
}

function stripApproval(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const out = { ...input };
  for (const k of APPROVAL_KEYS) delete out[k];
  return out;
}

/**
 * The ctx.concordLocalTier2 executor for a user, or undefined when no
 * paired device is online and unpaused (for code_execute: with an exec
 * grant). execute() queues one call for the daemon's long-poll and
 * resolves on its posted result; timeout/revoke resolve an honest
 * error, never a fabricated result.
 */
export function executorForUserTier2(userId, { timeoutMs = DEFAULT_CALL_TIMEOUT_MS, tool = null, now, deviceId = null, workspaceId = null } = {}) {
  if (!userId) return undefined;
  hydrate();
  const device = pickDevice(userId, tool, nowMs(now), { includeBlocked: true, deviceId, workspaceId });
  if (!device) return undefined;
  return {
    deviceId: device.id,
    ...(workspaceId ? { workspaceId: String(workspaceId) } : {}),
    grants: device.grants.map((g) => ({ ...g })),
    execute(toolName, input, context) {
      if (toolName === ROOT_CHALLENGE_TOOL) {
        // Server-only: a model/agent can never issue or answer a
        // spot-check, and can never clear a rootChanged flag.
        return Promise.resolve({
          ok: false, tool: toolName, code: "server_only_challenge",
          error: "Root spot-checks are issued by the server only. Nothing was run.",
        });
      }
      const live = pickDevice(userId, toolName, Date.now(), { includeBlocked: true, deviceId, workspaceId });
      const block = live ? deviceBlock(live) : null;
      if (live && block) {
        return Promise.resolve({ ok: false, tool: toolName, code: block.code, error: block.error });
      }
      if (!live) {
        const status = tier2StatusForUser(userId);
        const code = toolName === "code_execute" && status.connected && !status.execConnected
          ? "exec_not_granted" : "not_connected";
        return Promise.resolve({
          ok: false, tool: toolName, code,
          error: code === "exec_not_granted"
            ? (!effectivePolicy().execAllowed
              ? "Institution policy forbids running commands through Concord Local on this instance. Nothing was run."
              : "Your paired device is online but no workspace grant allows running commands. Enable exec for a workspace in Concord Local. Nothing was run.")
            : "No paired device is online. Open Concord Local on your computer (or pair one in Settings → Local files). Nothing was read, written, or run.",
        });
      }
      const callId = `t2_${++callSeq}_${crypto.randomBytes(6).toString("hex")}`;
      return new Promise((resolve) => {
        let settled = false;
        const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
        const timer = setTimeout(() => {
          calls.delete(callId);
          done({
            ok: false, tool: toolName, code: "device_timeout",
            error: "The paired device did not answer in time. No result was produced.",
          });
        }, timeoutMs);
        calls.set(callId, {
          callId, deviceId: live.id, userId: String(userId), tool: toolName,
          // Scoped executor: workspaceId is forced to the bound grant;
          // a spoofed workspaceId in input can never reroute the call.
          input: workspaceId && input && typeof input === "object" && !Array.isArray(input)
            ? { ...stripApproval(input), workspaceId: String(workspaceId) }
            : stripApproval(input),
          context: context ?? null,
          queuedAt: iso(Date.now()), expiresAt: iso(Date.now() + timeoutMs),
          state: "queued", resolve: done,
        });
        wakePollers(live.id);
      });
    },
  };
}

/**
 * Every Tier 2 grant this user actually has, across their devices
 * (lens workspace bindings validate against this — a grant on someone
 * else's device is simply absent, i.e. not found). Revoked devices
 * contribute nothing. Presence fields let callers label a bound grant
 * offline/paused/blocked instead of silently rerouting.
 */
export function tier2GrantsForUser(userId, { now } = {}) {
  if (!userId) return [];
  hydrate();
  const t = nowMs(now);
  const out = [];
  for (const d of devices.values()) {
    if (d.userId !== String(userId) || d.revoked) continue;
    for (const g of d.grants) {
      out.push({
        ...g,
        tier: 2,
        deviceId: d.id,
        deviceName: d.name,
        platform: d.platform,
        online: isOnline(d, t),
        paused: d.paused === true,
        blocked: deviceBlock(d)?.code ?? null,
        lastSeen: d.lastSeen,
      });
    }
  }
  return out;
}

/** Every printer on this user's devices, with whether its computer can be reached right now. */
export function printersForUser(userId, { now } = {}) {
  if (!userId) return [];
  hydrate();
  const t = nowMs(now);
  return [...devices.values()].filter((d) => d.userId === String(userId) && !d.revoked).flatMap((d) => (d.printers || []).map((p) => ({
    ...p, deviceId: d.id, deviceName: d.name, online: isOnline(d, t), paused: d.paused === true, blocked: deviceBlock(d)?.code ?? null,
  })));
}

/**
 * Executor pinned to one device+grant of this user (lens bindings), or
 * undefined when that device is not theirs / revoked. Unlike
 * executorForUserTier2 it is returned even while the device is
 * offline/paused so execute() can refuse with the honest reason;
 * it never falls back to another device or grant.
 */
export function executorForDeviceGrant(userId, deviceId, workspaceId, opts = {}) {
  if (!userId || !deviceId || !workspaceId) return undefined;
  hydrate();
  const device = devices.get(String(deviceId));
  if (!device || device.userId !== String(userId) || device.revoked) return undefined;
  const scoped = executorForUserTier2(userId, { ...opts, deviceId, workspaceId });
  if (scoped) return scoped;
  return {
    deviceId: device.id,
    workspaceId: String(workspaceId),
    grants: device.grants.map((g) => ({ ...g })),
    execute(toolName) {
      const live = devices.get(String(deviceId));
      const grant = live?.grants.find((g) => g.id === String(workspaceId));
      const block = live ? deviceBlock(live) : null;
      const code = !live || live.revoked || live.userId !== String(userId) ? "device_revoked"
        : !grant ? "grant_not_found"
        : block ? block.code
        : live.paused ? "device_paused"
        : toolName === "code_execute" && grant.exec !== true ? "exec_not_granted"
        : "not_connected";
      return Promise.resolve({
        ok: false, tool: toolName, code,
        error: code === "grant_not_found"
          ? "The bound workspace grant no longer exists on that device. Nothing was read, written, or run; re-bind the lens to a current grant."
          : code === "exec_not_granted"
            ? "The bound workspace grant does not allow running commands. Nothing was run."
            : "The bound paired device is not available right now (offline or paused). Nothing was read, written, or run.",
      });
    },
  };
}

/** Test seam: drop all registry state (never called in production paths). */
export function _resetTier2RegistryForTests() {
  pairingCodes.clear();
  pairingStarts = [];
  devices.clear();
  for (const call of calls.values()) {
    call.resolve({ ok: false, tool: call.tool, code: "device_revoked", error: "registry reset" });
  }
  calls.clear();
  for (const id of [...pollWaiters.keys()]) wakePollers(id);
  failedClaims = [];
  hydratedFrom = null;
}
