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
// Children restart with capped backoff after an unexpected exit, up to
// a consecutive-restart cap (CONCORD_REPLICA_MAX_RESTARTS, default 10),
// and are stopped when the primary stops. CONCORD_WORKERS is forced to 1 in the
// child environment so a replica never spawns replicas of its own.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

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

/**
 * Process start time (Linux /proc/<pid>/stat field 22, clock ticks
 * since boot), or null where /proc is unavailable. Paired with a pid
 * it identifies one process incarnation: a reused pid has a different
 * start time.
 */
export function readProcessStartTime(pid, readFile = readFileSync) {
  try {
    const stat = readFile(`/proc/${pid}/stat`, "utf8");
    // comm (field 2) may contain spaces/parens; fields after the last
    // ")" start at field 3, so starttime (field 22) is index 19 there.
    const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return rest[19] || null;
  } catch {
    return null;
  }
}

/**
 * Is the primary that spawned this replica still the same process?
 * kill(pid, 0) alone is not enough: after the primary dies its pid can
 * be reused by an unrelated process, and the replica would watch that
 * stranger forever. The start-time check (where /proc exists) pins the
 * incarnation; without it, a changed ppid means the spawner is gone
 * (the replica was reparented).
 */
export function parentAlive(parentPid, expectedStart = null, {
  killFn = (pid, signal) => process.kill(pid, signal),
  readStart = readProcessStartTime,
  ppid = process.ppid,
} = {}) {
  if (!Number.isInteger(parentPid) || parentPid <= 1) return false;
  try {
    killFn(parentPid, 0);
  } catch (e) {
    if (e?.code !== "EPERM") return false;
  }
  if (expectedStart) {
    const start = readStart(parentPid);
    if (start) return String(start) === String(expectedStart);
  }
  return ppid === parentPid;
}

export function buildReplicaEnv(env, { instance, port, parentPid = process.pid }) {
  const parentStart = readProcessStartTime(parentPid);
  return {
    ...env,
    PORT: String(port),
    CONCORD_READ_REPLICA: "1",
    CONCORD_WORKERS: "1",
    CONCORD_DISABLE_HEARTBEAT: "true",
    NODE_APP_INSTANCE: String(instance),
    // The child watches this pid and exits when the primary is gone, so
    // a primary killed without running shutdown callbacks never leaves
    // orphaned replicas holding their ports. The start time guards
    // against pid reuse (see parentAlive).
    CONCORD_REPLICA_PARENT_PID: String(parentPid),
    ...(parentStart ? { CONCORD_REPLICA_PARENT_START: String(parentStart) } : {}),
  };
}

/**
 * Child node flags: inherit the primary's, except an optional per-replica
 * heap ceiling (CONCORD_REPLICA_HEAP_MB) replaces any inherited one so
 * replica count and heap size can be budgeted independently.
 */
const REPLICA_HEAP_MIN_MB = 256;
const REPLICA_HEAP_MAX_MB = 65536;
// Debugger flags never reach a replica: --inspect-brk parks the child
// before it listens, and --inspect would fight the primary for the
// debug port. Both space and = forms go.
const INSPECT_FLAGS = ["--inspect", "--inspect-brk", "--inspect-port", "--inspect-publish-uid"];

export function buildReplicaExecArgv(env, execArgv = process.execArgv) {
  const rawHeap = Number(env?.CONCORD_REPLICA_HEAP_MB);
  const heapMb = Number.isInteger(rawHeap) && rawHeap >= 1
    ? Math.max(REPLICA_HEAP_MIN_MB, Math.min(rawHeap, REPLICA_HEAP_MAX_MB))
    : null;
  const kept = [];
  for (let i = 0; i < execArgv.length; i++) {
    const arg = execArgv[i];
    const name = arg.split("=")[0];
    const isHeap = name === "--max-old-space-size" || name === "--max_old_space_size";
    if (isHeap && heapMb !== null) {
      // Space form carries its value as the next argv entry; leaving it
      // behind makes node treat the number as the entry script.
      if (!arg.includes("=")) i++;
      continue;
    }
    if (INSPECT_FLAGS.includes(name)) {
      if (!arg.includes("=") && (name === "--inspect-port" || name === "--inspect-publish-uid")) i++;
      continue;
    }
    kept.push(arg);
  }
  if (heapMb !== null) kept.push(`--max-old-space-size=${heapMb}`);
  return kept;
}

/** Consecutive-restart cap: bounded env, default 10, 0 disables restarts. */
export function parseReplicaMaxRestarts(env = process.env) {
  const raw = env?.CONCORD_REPLICA_MAX_RESTARTS;
  if (raw === undefined || raw === "") return 10;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return 10;
  return Math.min(n, 50);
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
  const maxRestarts = parseReplicaMaxRestarts(env);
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

    // A spawn failure fires 'error' and may never fire 'exit'; both
    // paths funnel into one settled handler so the child restarts
    // exactly once per incarnation either way.
    let settled = false;
    const onGone = (code, signal) => {
      if (settled) return;
      settled = true;
      if (children.get(instance) === record) children.delete(instance);
      if (stopping) return;
      // A child that stayed up a while earns a fresh backoff ladder.
      const uptimeMs = now() - record.startedAt;
      const nextRestarts = uptimeMs > 60_000 ? 1 : restarts + 1;
      if (nextRestarts > maxRestarts) {
        log("error", "replica_worker_restart_cap_reached", { instance, port, code, signal, restarts, maxRestarts });
        children.set(instance, { ...record, child: null, failed: true });
        return;
      }
      const delayMs = Math.min(30_000, 1000 * 2 ** Math.min(nextRestarts - 1, 5));
      log("warn", "replica_worker_exited", { instance, port, code, signal, restartInMs: delayMs });
      record.timer = setTimeoutFn(() => startOne({ instance, port }, nextRestarts), delayMs);
      record.timer?.unref?.();
      children.set(instance, record);
    };
    child.on("error", (err) => {
      log("warn", "replica_worker_spawn_failed", { instance, port, error: String(err?.message || err) });
      onGone(null, null);
    });
    child.on("exit", (code, signal) => onGone(code, signal));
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
        failed: Boolean(r.failed),
      }));
    },
  };
}
