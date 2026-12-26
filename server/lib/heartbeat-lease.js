// server/lib/heartbeat-lease.js
//
// Who runs the heartbeat: this server, or workers/heartbeat-worker.js on another
// machine. The writer keeps one lease row; whoever holds it does the work.
//
//   CONCORD_HEARTBEAT_MODE=local (default)      this server, as always
//   CONCORD_HEARTBEAT_MODE=remote               only the machine holding the lease
//   CONCORD_HEARTBEAT_LOCAL_FALLBACK=1          in remote mode, take over when the lease
//                                               lapses. Off by default: the worker is
//                                               reported as down and nothing runs here.

export const LEASE_MS = 90_000; // renewed every 30 s, so two misses are forgiven
const REDO_AFTER_MS = 5 * 60_000; // a batch still open after this died with its process
const KEEP_BATCHES_MS = 7 * 24 * 3600_000;

export const heartbeatIsRemote = (env = process.env) => String(env.CONCORD_HEARTBEAT_MODE || "").toLowerCase() === "remote";
const fallsBack = (env) => env.CONCORD_HEARTBEAT_LOCAL_FALLBACK === "1";

function readLease(db) {
  try { return db?.prepare("SELECT * FROM heartbeat_worker_lease WHERE id = 1").get() || null; } catch { return null; }
}

/** May this process run the heartbeat right now? */
export function heartbeatRunsHere(db, { env = process.env, now = Date.now(), upSince = now - process.uptime() * 1000 } = {}) {
  if (!heartbeatIsRemote(env)) return true;
  if (!fallsBack(env)) return false;
  // Give a worker that is already running time to check in after a restart here.
  if (now - upSince < LEASE_MS) return false;
  return !((readLease(db)?.expires_at || 0) > now);
}

/** Take or renew the lease. Another live owner keeps it. */
export function takeLease(db, { owner, status = {}, now = Date.now() }) {
  const { changes } = db.prepare(`
    INSERT INTO heartbeat_worker_lease (id, owner, expires_at, seen_at, status_json) VALUES (1, @owner, @until, @now, @status)
    ON CONFLICT(id) DO UPDATE SET owner = @owner, expires_at = @until, seen_at = @now, status_json = @status
    WHERE owner = @owner OR expires_at <= @now
  `).run({ owner, until: now + LEASE_MS, now, status: JSON.stringify(status).slice(0, 4000) });
  const lease = readLease(db);
  return { ok: changes === 1, owner: lease?.owner, expiresAt: lease?.expires_at };
}

export function holdsLease(db, owner, now = Date.now()) {
  const l = readLease(db);
  return Boolean(l && owner && l.owner === owner && l.expires_at > now);
}

/** Claim a batch. `done` means it was applied before, and here is what it did. */
export function openBatch(db, batchId, now = Date.now()) {
  db.prepare("DELETE FROM heartbeat_worker_batches WHERE started_at < ?").run(now - KEEP_BATCHES_MS);
  const { changes } = db.prepare(`
    INSERT INTO heartbeat_worker_batches (batch_id, started_at) VALUES (?, ?)
    ON CONFLICT(batch_id) DO UPDATE SET started_at = excluded.started_at WHERE result_json IS NULL AND started_at < ?
  `).run(batchId, now, now - REDO_AFTER_MS);
  if (changes) return { state: "open" };
  const row = db.prepare("SELECT result_json FROM heartbeat_worker_batches WHERE batch_id = ?").get(batchId);
  return row?.result_json ? { state: "done", result: JSON.parse(row.result_json) } : { state: "running" };
}

export function closeBatch(db, batchId, result, { items = 0, errors = 0 } = {}) {
  db.transaction(() => {
    db.prepare("UPDATE heartbeat_worker_batches SET result_json = ? WHERE batch_id = ?").run(JSON.stringify(result), batchId);
    db.prepare("UPDATE heartbeat_worker_lease SET items_applied = items_applied + ?, errors = errors + ? WHERE id = 1").run(items, errors);
  })();
}

/** A batch that blew up is forgotten, so the worker may send it again. */
export function dropBatch(db, batchId) {
  db.prepare("DELETE FROM heartbeat_worker_batches WHERE batch_id = ? AND result_json IS NULL").run(batchId);
  db.prepare("UPDATE heartbeat_worker_lease SET errors = errors + 1 WHERE id = 1").run();
}

const iso = (ms) => (Number(ms) > 0 ? new Date(Number(ms)).toISOString() : null);

/** For admin and health status. */
export function remoteHeartbeatStatus(db, { env = process.env, now = Date.now(), lastConsolidationAt = null, dtus = [] } = {}) {
  if (!heartbeatIsRemote(env)) return { mode: "local" };
  const l = readLease(db);
  let said = {};
  try { said = JSON.parse(l?.status_json || "{}"); } catch { /* an unreadable report is no report */ }
  let mega = 0, hyper = 0;
  for (const d of dtus) { if (d?.tier === "mega") mega++; else if (d?.tier === "hyper") hyper++; }
  return {
    mode: "remote",
    worker: !l ? "never_seen" : l.expires_at > now ? "working" : "down",
    localFallback: fallsBack(env),
    owner: l?.owner || null,
    leaseExpiresAt: iso(l?.expires_at),
    lastSeenAt: iso(l?.seen_at),
    lastCycleAt: iso(said.lastCycleAt),
    lastConsolidationAt: iso(lastConsolidationAt),
    itemsApplied: l?.items_applied || 0,
    errors: (l?.errors || 0) + (Number(said.errors) || 0),
    lastError: typeof said.lastError === "string" ? said.lastError.slice(0, 200) : null,
    mega, hyper,
  };
}
