// Concord Local phone approvals — server queue (DESIGN §6/§8 Phase 3).
//
// Flow: the daemon hits a write/exec that needs approval and, instead
// of (or alongside) the local CLI prompt, asks the server to queue it:
//   daemon POST /api/local/device/approvals        (device auth)
//     { kind, workspaceId, workspaceName, summary, detail, argsHash }
//   user   GET  /api/local/approvals               (user auth, own only)
//   user   POST /api/local/approvals/:id/decide    { decision, via }
//   daemon GET  /api/local/device/approvals/:id?wait=ms   (device auth)
//     → { status, token? }  token delivered exactly once, on approval
//   daemon POST /api/local/device/approvals/:id/consume   (device auth)
//
// Trust rules, same doctrine as everywhere else here:
// - Only the paired device can create an approval, only for itself;
//   only its owner can see/decide it (existence never leaks across
//   users — someone else's approval is a 404).
// - The model has no path in: creation needs device auth, deciding
//   needs the signed-in person, minting needs the server key.
// - argsHash is daemon-computed (approvalArgsHash over the exact args
//   about to run); the server cannot recompute args it never sees, so
//   the binding is completed daemon-side at verify time — the signed
//   token binds that hash + device + workspace + kind, single-use,
//   ≤5 min. A token for different args verifies against nothing.
// - detail (diff/command shown on the phone) is display-only, size
//   capped, and never trusted for execution.
// - Institution policy gates creation: a kind the policy forbids
//   (exec off, max mode below read+write) cannot queue at all.
// - No signing key configured → approve fails honest 503 and the
//   approval stays pending; the local CLI path still works. Reject
//   never needs a key.
// - Pending approvals mirror into STATE (concordLocalApprovals) so a
//   restart inside the TTL doesn't strand the daemon; the minted
//   token itself is stored only as a hash.

import crypto from "node:crypto";
import { sha256Hex } from "../receipts/attest.js";
import { APPROVAL_KINDS, MAX_TOKEN_TTL_MS, mintApprovalToken } from "./approval-token.js";
import { approvalKindAllowed, effectivePolicy } from "./policy.js";
import { authenticateDevice, getDevice } from "./tier2-registry.js";

export const APPROVAL_TTL_MS = 5 * 60 * 1000;
const MAX_DETAIL_BYTES = 64 * 1024;
const MAX_PENDING_PER_DEVICE = 8;
const MAX_POLL_WAIT_MS = 25_000;

/** approvalId → record (serializable; token stored hashed only) */
const approvals = new Map();
/** approvalId → Set<wake fn> for daemon long-poll */
const waiters = new Map();
let hydratedFrom = null;

const nowMs = (now) => (typeof now === "number" && Number.isFinite(now) ? now : Date.now());
const iso = (ms) => new Date(ms).toISOString();
const fail = (status, code, error) => ({ ok: false, status, code, error });
const deviceAuthFail = () => fail(401, "device_auth_failed", "Device authentication failed. Re-pair this device in Concord.");

function stateStore() {
  const s = globalThis._concordSTATE;
  return s && typeof s === "object" ? s : null;
}
function hydrate() {
  const s = stateStore();
  if (!s || !Array.isArray(s.concordLocalApprovals)) return;
  if (hydratedFrom === s.concordLocalApprovals) return;
  hydratedFrom = s.concordLocalApprovals;
  for (const rec of s.concordLocalApprovals) {
    const clean = sanitizePersistedApproval(rec);
    if (clean && !approvals.has(clean.id)) approvals.set(clean.id, clean);
  }
}
function persist() {
  const s = stateStore();
  if (!s) return;
  try {
    // Decided/expired history is pruned to the last 100; pending all kept.
    const all = [...approvals.values()];
    const pending = all.filter((a) => a.status === "pending");
    const settled = all.filter((a) => a.status !== "pending").slice(-100);
    s.concordLocalApprovals = [...settled, ...pending].map((a) => ({ ...a }));
    hydratedFrom = s.concordLocalApprovals;
    if (typeof globalThis._concordSaveStateDebounced === "function") globalThis._concordSaveStateDebounced();
  } catch { /* best effort — in-memory queue stays authoritative */ }
}

const APPROVAL_STATUSES = new Set(["pending", "approved", "rejected", "expired", "consumed"]);
/** Persisted approvals are untrusted snapshot input, like devices. */
function sanitizePersistedApproval(rec) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  if (typeof rec.id !== "string" || !/^appr_[A-Za-z0-9_-]{1,80}$/.test(rec.id)) return null;
  if (typeof rec.userId !== "string" || !rec.userId) return null;
  if (typeof rec.deviceId !== "string" || !rec.deviceId) return null;
  if (!APPROVAL_KINDS.has(rec.kind)) return null;
  if (!/^[0-9a-f]{64}$/.test(String(rec.argsHash || ""))) return null;
  if (!APPROVAL_STATUSES.has(rec.status)) return null;
  if (!Number.isFinite(Date.parse(rec.createdAt)) || !Number.isFinite(Date.parse(rec.expiresAt))) return null;
  return {
    id: rec.id,
    userId: rec.userId,
    deviceId: rec.deviceId.slice(0, 80),
    deviceName: sanitizeDisplay(rec.deviceName ?? "Paired device", 120),
    kind: rec.kind,
    workspaceId: typeof rec.workspaceId === "string" ? rec.workspaceId.slice(0, 80) : null,
    workspaceName: typeof rec.workspaceName === "string" ? sanitizeDisplay(rec.workspaceName, 200) : null,
    summary: sanitizeDisplay(rec.summary ?? rec.kind, 500),
    detail: sanitizeDetail(rec.detail),
    argsHash: rec.argsHash,
    status: rec.status,
    createdAt: rec.createdAt,
    expiresAt: rec.expiresAt,
    decidedAt: Number.isFinite(Date.parse(rec.decidedAt)) ? rec.decidedAt : null,
    decidedVia: rec.decidedVia === "phone" || rec.decidedVia === "web" ? rec.decidedVia : null,
    tokenHash: /^[0-9a-f]{64}$/.test(String(rec.tokenHash || "")) ? rec.tokenHash : null,
    tokenExpiresAt: Number.isFinite(Date.parse(rec.tokenExpiresAt)) ? rec.tokenExpiresAt : null,
    tokenDeliveredAt: Number.isFinite(Date.parse(rec.tokenDeliveredAt)) ? rec.tokenDeliveredAt : null,
    consumedAt: Number.isFinite(Date.parse(rec.consumedAt)) ? rec.consumedAt : null,
  };
}

function wake(id) {
  const set = waiters.get(id);
  if (!set) return;
  waiters.delete(id);
  for (const fn of set) fn();
}

/** Expire pending approvals past TTL. Returns how many flipped. */
export function sweepApprovals(now) {
  hydrate();
  const t = nowMs(now);
  let flipped = 0;
  for (const a of approvals.values()) {
    if (a.status === "pending" && Date.parse(a.expiresAt) <= t) {
      a.status = "expired";
      flipped += 1;
      wake(a.id);
    }
  }
  if (flipped) persist();
  return flipped;
}

/** Display strings: no terminal escapes / control-char spoofing. */
function sanitizeDisplay(text, max) {
  return String(text ?? "")
    // eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function sanitizeDetail(detail) {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return {};
  let json;
  try { json = JSON.stringify(detail); } catch { return {}; }
  if (json.length > MAX_DETAIL_BYTES) {
    return { truncated: true, note: "Detail exceeded the size cap and was dropped; approve only if you can see the exact change on the device." };
  }
  return JSON.parse(json);
}

function publicApproval(a) {
  return {
    id: a.id, deviceId: a.deviceId, deviceName: a.deviceName,
    kind: a.kind, workspaceId: a.workspaceId, workspaceName: a.workspaceName,
    summary: a.summary, detail: a.detail, argsHash: a.argsHash,
    status: a.status, createdAt: a.createdAt, expiresAt: a.expiresAt,
    decidedAt: a.decidedAt, decidedVia: a.decidedVia,
  };
}

/** What an approval acts on: an announced printer for a print, else an announced workspace. */
const scopeOf = (device, kind, id) =>
  ((kind === "printer_print" ? device.printers : device.grants) || []).find((g) => g.id === id);

/** Daemon creates a pending approval for itself. */
export function createApproval({ deviceId, deviceToken, kind, workspaceId, workspaceName, summary, detail, argsHash, ttlMs, now } = {}) {
  const device = authenticateDevice({ deviceId, deviceToken });
  if (!device) return deviceAuthFail();
  if (!APPROVAL_KINDS.has(kind)) return fail(400, "unknown_kind", `kind must be one of ${[...APPROVAL_KINDS].join("|")}.`);
  if (!/^[0-9a-f]{64}$/.test(String(argsHash || ""))) {
    return fail(400, "invalid_args_hash", "argsHash must be the sha256 hex of approvalArgsHash(kind, workspaceId, args).");
  }
  if (!approvalKindAllowed(kind)) {
    return fail(403, "policy_forbidden", kind === "code_execute"
      ? "Institution policy forbids running commands through Concord Local on this instance. Nothing was queued."
      : kind === "printer_print" ? "Institution policy forbids printers through Concord Local on this instance. Nothing was queued."
      : "Institution policy caps Concord Local below read+write on this instance, so write approvals cannot queue.");
  }
  // The phone card must name a workspace this device actually announced
  // (heartbeat grants, already policy-capped). A queue request for an
  // unannounced workspace would let the card lie about its scope —
  // including when no grants were announced at all.
  const grant = scopeOf(device, kind, workspaceId);
  if (!grant) {
    return fail(403, "unknown_workspace", "This device has not announced that workspace or printer, so the approval cannot queue.");
  }
  // The kind must fit the announced grant: an exec approval for a
  // no-exec grant (or write for read-only) would mint a token for an
  // action the grant never allowed, under a misleading card.
  if (kind === "code_execute" && grant.exec !== true) {
    return fail(403, "exec_not_granted", "That workspace grant does not allow running commands, so this approval cannot queue.");
  }
  if (kind === "file_write" && grant.mode !== "read+write") {
    return fail(403, "mode_no_write", "That workspace grant is not read+write, so a write approval cannot queue.");
  }
  // Hardlink acknowledgement is local-only by design; the phone queue
  // must refuse it even if a daemon (old/buggy) tries to queue one.
  if (detail && typeof detail === "object"
    && (detail.hardlink === true || detail.requiresLocalAcknowledgement === true)) {
    return fail(403, "local_acknowledgement_required",
      "This write touches a hardlinked file and needs explicit acknowledgement at the device; it cannot be approved from the phone.");
  }
  const t = nowMs(now);
  sweepApprovals(t);
  const pendingMine = [...approvals.values()].filter((a) => a.deviceId === device.id && a.status === "pending");
  if (pendingMine.length >= MAX_PENDING_PER_DEVICE) {
    return fail(429, "too_many_pending", "Too many pending approvals for this device. Decide or let some expire first.");
  }
  const ttl = Math.min(Math.max(Number(ttlMs) || APPROVAL_TTL_MS, 10_000), APPROVAL_TTL_MS);
  const record = {
    id: `appr_${crypto.randomBytes(10).toString("hex")}`,
    userId: device.userId,
    deviceId: device.id,
    deviceName: device.name,
    kind,
    workspaceId: typeof workspaceId === "string" ? workspaceId.slice(0, 80) : null,
    // Name comes from the announced grant, never the request: the
    // card must not be able to relabel the workspace it acts on.
    workspaceName: sanitizeDisplay(grant.name, 200),
    summary: sanitizeDisplay(typeof summary === "string" && summary.trim() ? summary : kind, 500),
    detail: sanitizeDetail(detail),
    argsHash,
    status: "pending",
    createdAt: iso(t),
    expiresAt: iso(t + ttl),
    decidedAt: null,
    decidedVia: null,
    tokenHash: null,
    tokenExpiresAt: null,
    tokenDeliveredAt: null,
    consumedAt: null,
  };
  approvals.set(record.id, record);
  persist();
  return { ok: true, approval: publicApproval(record) };
}

/** Owner's approval list (phone/web cards). Pending first. */
export function listApprovals({ userId, now } = {}) {
  if (!userId) return fail(401, "auth_required", "Sign in to see pending approvals.");
  sweepApprovals(now);
  const mine = [...approvals.values()]
    .filter((a) => a.userId === String(userId))
    .sort((a, b) => (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1)
      || b.createdAt.localeCompare(a.createdAt));
  return { ok: true, approvals: mine.map(publicApproval) };
}

/**
 * Owner decides. Approve mints the signed token (hash stored, token
 * held only in memory until the daemon's single fetch — a restart
 * between decide and fetch loses the token, and the daemon then sees
 * approved-but-undeliverable and must re-request; never a re-mint of
 * the same approval, which would break single-use accounting).
 */
const undeliveredTokens = new Map(); // approvalId → token (memory only)
export function decideApproval({ userId, approvalId, decision, via, now } = {}) {
  if (!userId) return fail(401, "auth_required", "Sign in to decide an approval.");
  if (!["approved", "rejected"].includes(decision)) return fail(400, "bad_decision", "decision must be approved|rejected.");
  sweepApprovals(now);
  const a = approvals.get(String(approvalId || ""));
  if (!a || a.userId !== String(userId)) return fail(404, "approval_not_found", "No such pending approval.");
  if (a.status !== "pending") return fail(409, "already_decided", `This approval is already ${a.status}.`);
  const device = getDevice(a.deviceId);
  if (!device || device.revoked) {
    a.status = "expired";
    persist();
    wake(a.id);
    return fail(410, "device_revoked", "The device that asked was revoked, so this approval can no longer be granted.");
  }
  const t = nowMs(now);
  if (decision === "approved") {
    const grant = scopeOf(device, a.kind, a.workspaceId);
    if (!grant
      || (a.kind === "code_execute" && grant.exec !== true)
      || (a.kind === "file_write" && grant.mode !== "read+write")) {
      return fail(409, "grant_changed",
        "The workspace grant changed since this approval queued, so it can no longer be approved here. Re-request it on the device.");
    }
    if (!approvalKindAllowed(a.kind)) {
      return fail(403, "policy_forbidden", "Institution policy now forbids this action on this instance, so it cannot be approved here.");
    }
    let minted;
    try {
      minted = mintApprovalToken({
        approvalId: a.id, userId: a.userId, deviceId: a.deviceId, kind: a.kind,
        workspaceId: a.workspaceId, argsHash: a.argsHash,
        ttlMs: Math.min(MAX_TOKEN_TTL_MS, Math.max(1000, Date.parse(a.expiresAt) - t)),
        now: t,
      });
    } catch (e) {
      if (e?.code === "approval_signing_unavailable") {
        return fail(503, "approval_signing_unavailable",
          "Phone approval is not configured on this server (no signing key). Approve at the computer with `concord-local approvals approve`, or ask the admin to configure a signing key. The request stays pending until it expires.");
      }
      throw e;
    }
    undeliveredTokens.set(a.id, minted.token);
    a.tokenHash = sha256Hex(minted.token);
    a.tokenExpiresAt = iso(minted.payload.exp * 1000);
  }
  a.status = decision;
  a.decidedAt = iso(t);
  a.decidedVia = via === "phone" ? "phone" : "web";
  persist();
  wake(a.id);
  return { ok: true, approval: publicApproval(a) };
}

/**
 * Daemon long-poll for its own approval's outcome. The token rides
 * exactly one response; a second fetch reports token_already_delivered
 * so a replayed fetch can never resurrect it.
 */
export async function pollApproval({ deviceId, deviceToken, approvalId, waitMs, now } = {}) {
  const device = authenticateDevice({ deviceId, deviceToken });
  if (!device) return deviceAuthFail();
  sweepApprovals(now);
  const a = approvals.get(String(approvalId || ""));
  if (!a || a.deviceId !== device.id) return fail(404, "approval_not_found", "No such approval for this device.");
  const wait = Math.min(Math.max(Number(waitMs) || 0, 0), MAX_POLL_WAIT_MS);
  const deadline = Date.now() + wait;
  for (;;) {
    if (a.status !== "pending") {
      const out = { ok: true, status: a.status, approval: publicApproval(a) };
      if (a.status === "approved") {
        const token = undeliveredTokens.get(a.id);
        if (token && !a.tokenDeliveredAt) {
          undeliveredTokens.delete(a.id);
          a.tokenDeliveredAt = iso(nowMs(now));
          persist();
          out.token = token;
          out.tokenExpiresAt = a.tokenExpiresAt;
        } else if (a.tokenDeliveredAt) {
          out.token = null;
          out.tokenNote = "token_already_delivered";
        } else {
          out.token = null;
          out.tokenNote = "token_lost_server_restart_re_request";
        }
      }
      return out;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: true, status: "pending", approval: publicApproval(a) };
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, remaining);
      const fn = () => { clearTimeout(timer); resolve(); };
      if (!waiters.has(a.id)) waiters.set(a.id, new Set());
      waiters.get(a.id).add(fn);
    });
    sweepApprovals();
  }
}

/** Daemon reports it consumed the token (audit + replay accounting). */
export function consumeApproval({ deviceId, deviceToken, approvalId, now } = {}) {
  const device = authenticateDevice({ deviceId, deviceToken });
  if (!device) return deviceAuthFail();
  const a = approvals.get(String(approvalId || ""));
  if (!a || a.deviceId !== device.id) return fail(404, "approval_not_found", "No such approval for this device.");
  if (a.consumedAt) return fail(409, "already_consumed", "This approval was already consumed. Approvals are single-use.");
  if (a.status !== "approved") return fail(409, "not_approved", `This approval is ${a.status}, not approved.`);
  a.consumedAt = iso(nowMs(now));
  a.status = "consumed";
  persist();
  return { ok: true, status: "consumed" };
}

/** Test seam. */
export function _resetApprovalsForTests() {
  approvals.clear();
  undeliveredTokens.clear();
  for (const id of [...waiters.keys()]) wake(id);
  hydratedFrom = null;
}
