// server/lib/instance-role.js
//
// Which copy of the server this process is, when more than one runs on the same
// database (the launchd dual-HTTP shape: docs/MULTI_INSTANCE_LAUNCHD.md).
//
// NODE_APP_INSTANCE unset, empty or "0" is the primary: it runs everything, exactly
// as a single server always has. Any other value ("1", "2", …) is a secondary copy
// that serves requests only. It runs no heartbeat (server.js IS_HEARTBEAT_NODE) and,
// through skipOnSecondary(), none of the background jobs that write to or scan the
// shared database: embedding backfills, retro-tagging, backups, feed ingest,
// garbage collection, the autonomous crons. Before this guard a second copy ran all
// of them a second time against the same database (measured: a full 60k-DTU
// embedding backfill, a 60k-DTU retro-tag pass and a second backup, at the same
// CPU as the primary).
//
// Jobs that only touch this process's own memory (rate-limit and session map
// sweeps, metrics, the event-loop monitors) keep running on every copy; gate only
// what would be duplicated work on shared data.

/** True for the copy that owns background work (also the only copy, normally). */
export function isPrimaryInstance(env = process.env) {
  const v = env.NODE_APP_INSTANCE;
  return v === undefined || v === "" || String(v) === "0";
}

const _skipped = new Set();

/**
 * Returns true, and logs once per job, when this process is a secondary copy and
 * the named background job must not start here. Callers return early on true.
 * @param {string} job
 * @param {(level: string, event: string, data: object) => void} [log]
 * @param {Record<string, string | undefined>} [env]
 */
export function skipOnSecondary(job, log, env = process.env) {
  if (isPrimaryInstance(env)) return false;
  if (!_skipped.has(job)) {
    _skipped.add(job);
    try { log?.("info", "background_job_skipped_secondary", { job, nodeAppInstance: String(env.NODE_APP_INSTANCE) }); } catch { /* logging is best-effort */ }
  }
  return true;
}

/** Jobs this process has skipped, for /health-style reporting and tests. */
export function skippedBackgroundJobs() { return [..._skipped].sort(); }

/** Test hook. */
export function _resetSkippedForTest() { _skipped.clear(); }
