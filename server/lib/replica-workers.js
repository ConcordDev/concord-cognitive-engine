// server/lib/replica-workers.js
//
// Optional read-replica worker processes, spawned by the primary.
//
// CONCORD_WORKERS is the total process count. The default, 1, is the
// single-process behavior: nothing is spawned. With N > 1 the primary
// keeps serving its own port (all writes, plus every read) and spawns
// N - 1 replica children on the following ports. Each child runs with
// CONCORD_READ_REPLICA=1, so its database handle is read-only and the
// replica request gate rejects anything outside the vetted pure-read
// allowlist; writes therefore stay on the primary even if a request is
// misrouted. Routing eligible reads to the replica ports is the job of
// whatever sits in front of the primary (the read router / reverse
// proxy); this module only owns process lifecycle.
//
// Children restart with capped backoff after an unexpected exit and are
// stopped when the primary stops. CONCORD_WORKERS is forced to 1 in the
// child environment so a replica never spawns replicas of its own.

import { spawn } from "node:child_process";

export const MAX_WORKERS = 5; // primary + up to four replicas

/**
 * Parse CONCORD_WORKERS. Unset/empty/invalid means 1 (single process).
 * Values above MAX_WORKERS clamp to MAX_WORKERS.
 */
export function parseWorkerCount(env = process.env) {
  const raw = env?.CONCORD_WORKERS;
  if (raw === undefined || raw === "") return { total: 1, clamped: false, invalid: false };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return { total: 1, clamped: false, invalid: true };
  if (n > MAX_WORKERS) return { total: MAX_WORKERS, clamped: true, invalid: false };
  return { total: n, clamped: false, invalid: false };
}

/**
 * Replica plan for a total process count: one entry per replica child,
 * on consecutive ports after the primary's.
 */
export function planReplicaWorkers({ total = 1, basePort } = {}) {
  const replicas = Math.max(0, Math.min(total, MAX_WORKERS) - 1);
  const plan = [];
  for (let i = 1; i <= replicas; i++) {
    const port = Number(basePort) + i;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, error: "replica_port_out_of_range", plan: [] };
    }
    plan.push({ instance: i, port });
  }
  return { ok: true, plan };
}

export function buildReplicaEnv(env, { instance, port, parentPid = process.pid }) {
  return {
    ...env,
    PORT: String(port),
    CONCORD_READ_REPLICA: "1",
    CONCORD_WORKERS: "1",
    CONCORD_DISABLE_HEARTBEAT: "true",
    NODE_APP_INSTANCE: String(instance),
    // The child watches this pid and exits when the primary is gone, so
    // a primary killed without running shutdown callbacks never leaves
    // orphaned replicas holding their ports.
    CONCORD_REPLICA_PARENT_PID: String(parentPid),
  };
}

/**
 * Child node flags: inherit the primary's, except an optional per-replica
 * heap ceiling (CONCORD_REPLICA_HEAP_MB) replaces any inherited one so
 * replica count and heap size can be budgeted independently.
 */
export function buildReplicaExecArgv(env, execArgv = process.execArgv) {
  const heapMb = Number(env?.CONCORD_REPLICA_HEAP_MB);
  if (!Number.isInteger(heapMb) || heapMb < 1) return [...execArgv];
  const kept = execArgv.filter(
    (arg) => !arg.startsWith("--max-old-space-size") && !arg.startsWith("--max_old_space_size"),
  );
  return [...kept, `--max-old-space-size=${heapMb}`];
}

/**
 * Spawn and supervise the replica children for a plan. Returns a handle
 * with stop() and stats(). spawnFn/log/timers are injectable for tests.
 */
export function spawnReplicaWorkers({
  plan,
  entry,
  env = process.env,
  execArgv = process.execArgv,
  spawnFn = spawn,
  log = () => {},
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  now = Date.now,
} = {}) {
  const children = new Map(); // instance -> { child, port, restarts, startedAt, timer }
  let stopping = false;

  function startOne({ instance, port }, restarts = 0) {
    if (stopping) return;
    const child = spawnFn(process.execPath, [...buildReplicaExecArgv(env, execArgv), entry], {
      env: buildReplicaEnv(env, { instance, port }),
      stdio: "inherit",
    });
    const record = { child, port, restarts, startedAt: now(), timer: null };
    children.set(instance, record);
    log("info", "replica_worker_started", { instance, port, pid: child.pid ?? null, restarts });

    child.on("error", (err) => {
      log("warn", "replica_worker_spawn_failed", { instance, port, error: String(err?.message || err) });
    });
    child.on("exit", (code, signal) => {
      if (children.get(instance) === record) children.delete(instance);
      if (stopping) return;
      // A child that stayed up a while earns a fresh backoff ladder.
      const uptimeMs = now() - record.startedAt;
      const nextRestarts = uptimeMs > 60_000 ? 1 : restarts + 1;
      const delayMs = Math.min(30_000, 1000 * 2 ** Math.min(nextRestarts - 1, 5));
      log("warn", "replica_worker_exited", { instance, port, code, signal, restartInMs: delayMs });
      record.timer = setTimeoutFn(() => startOne({ instance, port }, nextRestarts), delayMs);
      record.timer?.unref?.();
      children.set(instance, record);
    });
  }

  for (const item of plan || []) startOne(item);

  return {
    stop() {
      stopping = true;
      for (const record of children.values()) {
        if (record.timer) clearTimeoutFn(record.timer);
        try { record.child?.kill?.("SIGTERM"); } catch { /* already gone */ }
      }
      children.clear();
    },
    stats() {
      return [...children.entries()].map(([instance, r]) => ({
        instance,
        port: r.port,
        pid: r.child?.pid ?? null,
        restarts: r.restarts,
        running: Boolean(r.child) && r.child.exitCode === null && !r.child.killed,
      }));
    },
  };
}
