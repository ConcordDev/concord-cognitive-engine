// server/routes/heartbeat-worker.js
//
// The door for workers/heartbeat-worker.js, mounted at /api/internal/heartbeat.
//
//   GET  /dtus    a page of thoughts, straight from the database. A read replica serves this too.
//   POST /lease   "I'm running it": renews the lease, and says what is due
//   POST /apply   one small batch of results, applied once however often it is sent
//
// Every call needs CONCORD_HEARTBEAT_WORKER_TOKEN and must come from this machine
// or the private network. With no token set, there is no door.

import express from "express";
import crypto from "node:crypto";
import { isLoopbackAddress, normalizeIp } from "../lib/trusted-client-ip.js";
import { takeLease, holdsLease, openBatch, closeBatch, dropBatch, heartbeatIsRemote } from "../lib/heartbeat-lease.js";

const MIN_TOKEN = 24;
const MAX_OPS = 8;
const MAX_CLUSTERS = 8;
const MAX_IDS = 500;

const str = (v, max = 200) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/** Loopback, or the private mesh ranges (100.64.0.0/10 and fd7a:115c:a1e0::/48). */
export function isPrivateCaller(ip) {
  const s = normalizeIp(ip);
  if (isLoopbackAddress(s) || s.startsWith("fd7a:115c:a1e0:")) return true;
  const [a, b] = s.split(".").map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

/** Every hop must be private: the public site reaches this server through a local proxy too. */
export function callerIsPrivate(req) {
  const h = req.headers;
  const hops = [h["x-forwarded-for"], h["cf-connecting-ip"], h["x-real-ip"]].flatMap((v) => String(v || "").split(",")).map((v) => v.trim()).filter(Boolean);
  return !h.forwarded && [req.socket?.remoteAddress, ...hops].every((ip) => isPrivateCaller(ip));
}

function tokenMatches(given, want) {
  const hash = (v) => crypto.createHash("sha256").update(String(v)).digest();
  return crypto.timingSafeEqual(hash(given), hash(want));
}

function requireWorkerToken(req, res, next) {
  const want = process.env.CONCORD_HEARTBEAT_WORKER_TOKEN || "";
  if (want.length < MIN_TOKEN || !callerIsPrivate(req)) return res.status(404).json({ ok: false, error: "not_found" });
  const given = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
  if (!given || !tokenMatches(given, want)) return res.status(401).json({ ok: false, error: "bad_worker_token" });
  return next();
}

/** What grouping needs, and nothing else. */
const slim = (d) => ({
  id: d.id, title: d.title, tags: d.tags, tier: d.tier, scope: d.scope, visibility: d.visibility, createdAt: d.createdAt, updatedAt: d.updatedAt,
  creator_id: d.creator_id || d.creatorId || d.createdBy || d.userId, world_id: d.world_id || d.worldId,
  meta: { scope: d.meta?.scope, world_id: d.meta?.world_id || d.meta?.worldId, creatorId: d.meta?.creatorId },
});

function readPage(db, after, limit, full) {
  // Every save replaces its row, so rowid order is the order things changed in.
  const rows = db.prepare("SELECT rowid AS n, data FROM dtu_store WHERE rowid > ? ORDER BY rowid LIMIT ?").all(after, limit);
  const dtus = [];
  for (const r of rows) {
    try { const d = JSON.parse(r.data); if (d?.id) dtus.push(full ? d : slim(d)); } catch { /* skip a row that isn't JSON */ }
  }
  return { ok: true, dtus, next: rows.length ? rows[rows.length - 1].n : after, more: rows.length === limit };
}

/**
 * @param {object} p
 * @param {() => object} p.getDb
 * @param {boolean} p.readOnly       a replica: reads only
 * @param {() => null|{status: number, reason: string, retryAfter: number}} p.busy
 * @param {() => {allow: boolean, reason?: string, release: Function}} p.admit  the background governor
 * @param {() => Promise<object>|object} p.brief      what the worker should do now
 * @param {Record<string, (op: object) => Promise<object>>} p.apply  one handler per kind of result
 */
export function createHeartbeatWorkerRouter({ getDb, readOnly = false, busy = () => null, admit = () => ({ allow: true, release() {} }), brief = () => ({}), apply = {}, log = () => {} }) {
  const r = express.Router();
  r.use(requireWorkerToken, express.json({ limit: "2mb" }));

  r.get("/dtus", (req, res) => {
    const after = Math.max(0, Math.trunc(Number(req.query.after)) || 0);
    const limit = Math.min(500, Math.max(1, Math.trunc(Number(req.query.limit)) || 500));
    try { return res.json(readPage(getDb(), after, limit, req.query.full === "1")); }
    catch (e) { log("warn", "heartbeat_worker_read_failed", { error: e?.message }); return res.status(500).json({ ok: false, error: "read_failed" }); }
  });
  if (readOnly) return r;

  r.post("/lease", async (req, res) => {
    const owner = str(req.body?.owner);
    if (!owner) return res.status(400).json({ ok: false, error: "owner required" });
    if (!heartbeatIsRemote()) return res.status(409).json({ ok: false, error: "heartbeat_is_local" });
    const lease = takeLease(getDb(), { owner, status: req.body.status && typeof req.body.status === "object" ? req.body.status : {} });
    if (!lease.ok) return res.status(409).json({ ok: false, error: "lease_held", owner: lease.owner });
    return res.json({ ...lease, ...(await brief()) });
  });

  r.post("/apply", async (req, res) => {
    const db = getDb();
    const batchId = str(req.body?.batchId);
    const ops = req.body?.ops;
    if (!batchId || !Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) return res.status(400).json({ ok: false, error: "batchId and 1 to 8 ops required" });
    const wrong = ops.find((op) => !Object.hasOwn(apply, op?.op) || (op.clusters && !clustersOk(op.clusters)));
    if (wrong) return res.status(400).json({ ok: false, error: "bad_op", op: str(wrong?.op) });
    if (!heartbeatIsRemote() || !holdsLease(db, str(req.body.owner))) return res.status(409).json({ ok: false, error: "no_lease" });

    const later = (status, reason, seconds) => res.status(status).set("Retry-After", String(seconds)).json({ ok: false, error: reason, retryAfter: seconds });
    const load = busy();
    if (load) return later(load.status, load.reason, load.retryAfter);
    const turn = admit();
    if (!turn.allow) return later(429, turn.reason || "background_paused", 30);

    try {
      const batch = openBatch(db, batchId);
      if (batch.state === "done") { turn.release(); return res.json({ ...batch.result, repeated: true }); }
      if (batch.state === "running") { turn.release(); return later(429, "batch_running", 15); }
      const results = [];
      for (const op of ops) results.push(await apply[op.op](op));
      const result = { ok: true, results };
      closeBatch(db, batchId, result, {
        items: results.reduce((n, x) => n + (Number(x.items) || 0), 0),
        errors: results.filter((x) => x.ok === false).length,
      });
      turn.release();
      return res.json(result);
    } catch (e) {
      dropBatch(db, batchId);
      turn.release({ ok: false, error: e?.message });
      log("warn", "heartbeat_worker_apply_failed", { batchId, error: e?.message });
      return res.status(500).json({ ok: false, error: "apply_failed" });
    }
  });
  return r;
}

function clustersOk(clusters) {
  return Array.isArray(clusters) && clusters.length <= MAX_CLUSTERS
    && clusters.every((ids) => Array.isArray(ids) && ids.length >= 2 && ids.length <= MAX_IDS && ids.every((id) => str(id)));
}
