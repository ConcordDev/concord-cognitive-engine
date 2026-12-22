// Concord Local watch → lens invalidation.
//
// Daemons report file-watch events on heartbeat (path/kind/hash only,
// never content). This store is the server-side consumption seam that
// was missing: events are validated against the reporting device's
// OWN announced grants (a device cannot invalidate another user's —
// or another workspace's — lenses by naming them), never-listed and
// traversal-shaped paths are dropped, duplicates collapse, and each
// accepted event gets a per-user sequence number so lens UIs can poll
// `GET /api/local/watch/invalidations?since=<seq>` and re-read only
// what changed. Invalidations are labelled external-change hints:
// they say "re-read", they never carry content and never authorize
// anything. Tier 1 (browser grant) has no watch channel — labelled
// in the route response, not faked.

import { isNeverPath } from "./package.js";

export const WATCH_LIMITS = Object.freeze({
  maxEventsPerUser: 500,
  maxEventsPerHeartbeat: 200,
  maxPathChars: 500,
});
const KINDS = new Set(["changed", "created", "created-or-moved", "deleted", "rename", "change"]);
const SHA256_RE = /^[0-9a-f]{64}$/;

/** userId -> { seq, events: [{seq,deviceId,workspaceId,path,kind,hash,at}] } */
const stores = new Map();

function storeFor(userId) {
  let s = stores.get(userId);
  if (!s) { s = { seq: 0, events: [] }; stores.set(userId, s); }
  return s;
}

/**
 * Validate one raw watch event against the device's announced grants.
 * Returns the clean event or null (dropped, never an error to the
 * daemon — a spoofed event must not become a heartbeat failure).
 */
export function sanitizeWatchEvent(raw, announcedWorkspaceIds) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const workspaceId = typeof raw.workspaceId === "string" ? raw.workspaceId.slice(0, 80) : null;
  if (!workspaceId || !announcedWorkspaceIds.has(workspaceId)) return null;
  let path = typeof raw.path === "string" ? raw.path.replace(/\\/g, "/") : null;
  if (!path || path.length > WATCH_LIMITS.maxPathChars) return null;
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return null;
  const segments = path.split("/").filter((s) => s && s !== ".");
  if (!segments.length || segments.includes("..")) return null;
  path = segments.join("/");
  if (isNeverPath(path)) return null;
  // Control characters in a path are display-spoofing, not filenames
  // this channel will relay to a lens UI.
  // eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
  if (/[\u0000-\u001f\u007f]/.test(path)) return null;
  const kind = KINDS.has(raw.kind) ? raw.kind : "changed";
  const hash = typeof raw.hash === "string" && SHA256_RE.test(raw.hash) ? raw.hash : null;
  return { workspaceId, path, kind, hash };
}

/**
 * Ingest one heartbeat's watch events for a device. Returns accepted
 * events (with seq). Consecutive duplicates (same workspace+path+
 * kind+hash as the latest stored event for that path) collapse.
 */
export function ingestWatchEvents({ userId, deviceId, grants, watchEvents, now } = {}) {
  if (!userId || !Array.isArray(watchEvents) || watchEvents.length === 0) return [];
  const announced = new Set((Array.isArray(grants) ? grants : []).map((g) => g?.id).filter(Boolean));
  if (announced.size === 0) return [];
  const store = storeFor(String(userId));
  const at = new Date(typeof now === "number" ? now : Date.now()).toISOString();
  const accepted = [];
  for (const raw of watchEvents.slice(-WATCH_LIMITS.maxEventsPerHeartbeat)) {
    const clean = sanitizeWatchEvent(raw, announced);
    if (!clean) continue;
    const last = [...store.events].reverse()
      .find((e) => e.workspaceId === clean.workspaceId && e.path === clean.path);
    if (last && last.kind === clean.kind && last.hash === clean.hash
      && last.deviceId === String(deviceId || "")) continue;
    store.seq += 1;
    const event = {
      seq: store.seq,
      deviceId: deviceId ? String(deviceId) : null,
      ...clean,
      at,
      label: "external-change",
    };
    store.events.push(event);
    accepted.push(event);
  }
  if (store.events.length > WATCH_LIMITS.maxEventsPerUser) {
    store.events = store.events.slice(-WATCH_LIMITS.maxEventsPerUser);
  }
  return accepted;
}

/** Events for a user after `since` seq (0 = all retained). */
export function watchEventsSince(userId, since = 0) {
  const store = stores.get(String(userId || ""));
  if (!store) return { seq: 0, events: [] };
  const from = Number.isInteger(since) && since > 0 ? since : 0;
  return { seq: store.seq, events: store.events.filter((e) => e.seq > from).map((e) => ({ ...e })) };
}

/** Latest invalidation seq for one workspace (binding freshness). */
export function latestWatchSeq(userId, workspaceId, deviceId = null) {
  const store = stores.get(String(userId || ""));
  if (!store) return 0;
  let latest = 0;
  for (const e of store.events) {
    if (e.workspaceId === workspaceId && (!deviceId || e.deviceId === deviceId)) {
      latest = Math.max(latest, e.seq);
    }
  }
  return latest;
}

/** Test seam. */
export function _resetWatchForTests() {
  stores.clear();
}
