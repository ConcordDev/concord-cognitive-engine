// Concord Local Tier 1 — server half of the client relay.
//
// The server cannot touch a user's disk. When a browser session holds
// a folder grant (Settings → Local files), it announces the grant over
// its existing Socket.IO connection and answers tool calls on the ack:
//
//   client → server  "concord-local:grants"    { grants: [{id,name,mode}] }
//   server → client  "concord-local:tool-call" { id, tool, input, context }
//   client → server  ack(result)  // result + unsigned client receipt
//
// executorForUser(userId) returns the ctx.concordLocalTier1 executor
// ({ execute(tool, input, context) }) the agents domain and the chat
// local_file tool route through, or undefined when no live socket for
// that user has announced a grant — callers then report not_connected
// honestly instead of inventing file contents.
//
// Trust rules (DESIGN §5): the grant announcement is a claim by that
// user's own browser session; tool execution and grant enforcement
// happen in the browser under the File System Access permission, so a
// lying client can only lie about its own files. Receipts arriving on
// the ack are client claims: labels are forced to attestedBy:"client"
// / unsigned here even if the client sent a signature block claiming
// otherwise, the digest is re-derived and checked, and the server
// countersigns only "received exactly this claim" via attest.js
// (unsigned-with-reason when no signing key is configured). File
// content never enters the server receipt — digest + tool trace only,
// so a turn-ledger entry can carry it without carrying the file.

import { canonicalJson, sha256Hex } from "../receipts/attest.js";
import { countersignCustody } from "../receipts/declarations.js";
import { capGrants } from "./policy.js";

export const TIER1_EVENTS = Object.freeze({
  grants: "concord-local:grants",
  toolCall: "concord-local:tool-call",
});
export const TIER1_RECEIPT_SCHEMA = "concord-local-tier1-receipt/1";
const MODES = new Set(["read", "read+propose", "read+write"]);
const MAX_GRANTS = 16;
const MAX_RESULT_BYTES = 1_500_000;
const DEFAULT_TIMEOUT_MS = 20_000;

/** socketId → { socket, userId, grants, announcedAt } */
const sessions = new Map();
const registered = new WeakSet();
let callSeq = 0;

export function sanitizeGrants(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const g of raw.slice(0, MAX_GRANTS)) {
    if (!g || typeof g !== "object") continue;
    const id = typeof g.id === "string" ? g.id.slice(0, 80) : "";
    const name = typeof g.name === "string" ? g.name.slice(0, 200) : "";
    if (!id || !name || !MODES.has(g.mode)) continue;
    if (seen.has(id)) continue; // duplicate id: first wins, no mode/source shadowing
    seen.add(id);
    // Tier 0.5 imported copies announce source so surfaces can label
    // copies-vs-live; allowlist only, anything else is dropped.
    const source = g.source === "imported-copy" ? "imported-copy" : undefined;
    out.push(source ? { id, name, mode: g.mode, source } : { id, name, mode: g.mode });
  }
  return out;
}

/**
 * Wire one authenticated socket into the relay. Idempotent per socket.
 * userId comes from socket.data (set by the io.use auth middleware);
 * an unauthenticated socket announces nothing and gets no executor.
 */
export function registerTier1Socket(socket) {
  if (!socket || typeof socket.on !== "function" || registered.has(socket)) return false;
  registered.add(socket);
  socket.on(TIER1_EVENTS.grants, (payload) => {
    const userId = socket.data?.userId || null; // never the handshake: the client controls it
    // Institution policy caps the announced modes server-side; the
    // browser still enforces its own grant, this is the floor.
    const grants = capGrants(sanitizeGrants(payload?.grants)).grants;
    if (!userId || grants.length === 0) {
      sessions.delete(socket.id);
      return;
    }
    sessions.set(socket.id, { socket, userId: String(userId), grants, announcedAt: Date.now() });
  });
  socket.on("disconnect", () => sessions.delete(socket.id));
  return true;
}

function sessionForUser(userId) {
  if (!userId) return null;
  let best = null;
  for (const s of sessions.values()) {
    if (s.userId !== String(userId)) continue;
    if (s.socket.connected === false) continue;
    if (!best || s.announcedAt > best.announcedAt) best = s;
  }
  return best;
}

export function tier1GrantsForUser(userId) {
  return sessionForUser(userId)?.grants ?? [];
}
export function tier1ConnectedForUser(userId) {
  return sessionForUser(userId) !== null;
}

/**
 * Validate + relabel a client receipt. Returns null for a malformed
 * receipt (the tool result still stands; only the receipt is dropped).
 * A client-sent signature is never trusted: the block is rebuilt
 * unsigned/client, with digestValid saying whether the digest the
 * client computed matches the body it sent.
 */
export function normalizeClientReceipt(receipt, tool) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return null;
  if (receipt.receiptSchema !== TIER1_RECEIPT_SCHEMA) return null;
  const { signature: _claimed, ...body } = receipt;
  const digest = sha256Hex(canonicalJson(body));
  const claimedDigest = typeof _claimed?.digest === "string" ? _claimed.digest : null;
  return {
    ...body,
    tool: typeof body.tool === "string" ? body.tool : tool,
    execution: "DEVICE_EXECUTED",
    device: { attestedBy: "client", runner: "browser", label: "ran on your device" },
    signature: {
      alg: "Ed25519",
      canon: "sorted-json-v1",
      digest,
      keyId: null,
      signature: null,
      reason: "client_unsigned_no_device_key",
    },
    digestValid: claimedDigest === null ? null : claimedDigest === digest,
  };
}

/**
 * Server countersignature over the client claim: "Concord received
 * exactly this receipt digest for this tool call." Signed when a
 * receipt key is configured, unsigned-with-reason otherwise — never a
 * throwaway key (attest.js rule). Carries no file content.
 */
export function serverReceiptFor(clientReceipt, { userId, tool } = {}) {
  if (!clientReceipt) return null;
  return countersignCustody({
    receiptSchema: "concord-local-tier1-server-receipt/1",
    tier: 1,
    tool: tool || clientReceipt.tool,
    op: clientReceipt.op ?? null,
    workspaceName: clientReceipt.workspaceName ?? null,
    mode: clientReceipt.mode ?? null,
    path: clientReceipt.path ?? null,
    ok: clientReceipt.ok === true,
    code: clientReceipt.code ?? null,
    beforeFingerprint: clientReceipt.beforeFingerprint ?? null,
    afterFingerprint: clientReceipt.afterFingerprint ?? null,
    proposalId: clientReceipt.proposalId ?? null,
    clientReceiptDigest: clientReceipt.signature.digest,
    clientDigestValid: clientReceipt.digestValid,
    attestedBy: "client",
    serverStatement:
      "Concord did not read or write this file. The operation ran in the user's browser under their folder grant (client-attested, unsigned); Concord checked the receipt digest and signed what it received.",
    userId: userId ? String(userId) : null,
  });
}

function annotate(result, { userId, tool }) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { ok: false, tool, code: "io_error", error: "The browser relay returned a malformed result." };
  }
  let bytes = 0;
  try { bytes = JSON.stringify(result).length; } catch { bytes = Infinity; }
  if (bytes > MAX_RESULT_BYTES) {
    return { ok: false, tool, code: "too_large", error: "The browser relay result exceeded the size cap and was dropped." };
  }
  const out = { ...result };
  if (out.receipt !== undefined) {
    const normalized = normalizeClientReceipt(out.receipt, tool);
    out.receipt = normalized;
    out.serverReceipt = serverReceiptFor(normalized, { userId, tool });
  }
  return out;
}

/**
 * The ctx.concordLocalTier1 executor for a user, or undefined when no
 * live granted session exists. execute() round-trips one tool call to
 * the browser and resolves the ack; timeout/disconnect resolve an
 * honest error, never a fabricated result.
 */
export function executorForUser(userId, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const session = sessionForUser(userId);
  if (!session) return undefined;
  return {
    grants: session.grants,
    execute(tool, input, context) {
      const live = sessionForUser(userId);
      if (!live) {
        return Promise.resolve({
          ok: false, tool, code: "not_connected",
          error: "The folder grant session disconnected. Re-grant in Settings → Local files. No file was read or written.",
        });
      }
      const id = `t1_${++callSeq}_${Date.now().toString(36)}`;
      return new Promise((resolve) => {
        let settled = false;
        const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
        const timer = setTimeout(() => done({
          ok: false, tool, code: "relay_timeout",
          error: "The browser holding the folder grant did not answer in time. No result was produced.",
        }), timeoutMs);
        try {
          live.socket.emit(TIER1_EVENTS.toolCall, { id, tool, input, context }, (ack) =>
            done(annotate(ack, { userId, tool })));
        } catch (e) {
          done({ ok: false, tool, code: "io_error", error: String(e?.message || e) });
        }
      });
    },
  };
}

/**
 * Executor pinned to one announced grant of this user (lens workspace
 * bindings): workspaceId is forced on every call, so input cannot
 * reroute to another grant. Undefined when that grant is not announced
 * by this user's live session — someone else's grant is not found.
 * Tier 0.5 imported copies announce source:"imported-copy" on the
 * grant; callers label the tier from that, never from client claims
 * beyond the allowlisted source field sanitizeGrants passes.
 */
export function executorForUserGrant(userId, workspaceId, opts = {}) {
  if (!userId || !workspaceId) return undefined;
  const grant = tier1GrantsForUser(userId).find((g) => g.id === String(workspaceId));
  if (!grant) return undefined;
  const base = executorForUser(userId, opts);
  if (!base) return undefined;
  return {
    grants: base.grants,
    workspaceId: grant.id,
    execute(tool, input, context) {
      const live = tier1GrantsForUser(userId).find((g) => g.id === String(workspaceId));
      if (!live) {
        return Promise.resolve({
          ok: false, tool, code: "grant_not_found",
          error: "The bound folder grant is no longer announced by your browser session. Nothing was read or written; re-grant/re-bind in Settings → Local files.",
        });
      }
      const forced = input && typeof input === "object" && !Array.isArray(input)
        ? { ...input, workspaceId: grant.id }
        : input;
      return base.execute(tool, forced, context);
    },
  };
}

/** Test seam: drop all sessions (never called in production paths). */
export function _resetTier1RelayForTests() {
  sessions.clear();
}
