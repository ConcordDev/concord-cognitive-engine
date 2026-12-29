// Replica worker planning/supervision: default is single-process.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  parseWorkerCount,
  planReplicaWorkers,
  buildReplicaEnv,
  buildReplicaExecArgv,
  spawnReplicaWorkers,
  parentAlive,
  MAX_WORKERS,
} from "../lib/replica-workers.js";

describe("replica workers", () => {
  it("defaults to one process and rejects invalid counts", () => {
    assert.deepEqual(parseWorkerCount({}), { total: 1, clamped: false, invalid: false });
    assert.deepEqual(parseWorkerCount({ CONCORD_WORKERS: "" }), { total: 1, clamped: false, invalid: false });
    assert.deepEqual(parseWorkerCount({ CONCORD_WORKERS: "3" }), { total: 3, clamped: false, invalid: false });
    assert.equal(parseWorkerCount({ CONCORD_WORKERS: "0" }).total, 1);
    assert.equal(parseWorkerCount({ CONCORD_WORKERS: "many" }).invalid, true);
    const clamped = parseWorkerCount({ CONCORD_WORKERS: "99" });
    assert.equal(clamped.total, MAX_WORKERS);
    assert.equal(clamped.clamped, true);
  });

  it("plans replicas on consecutive ports after the primary", () => {
    assert.deepEqual(planReplicaWorkers({ total: 1, basePort: 5050 }).plan, []);
    assert.deepEqual(planReplicaWorkers({ total: 3, basePort: 5050 }).plan, [
      { instance: 1, port: 5051 },
      { instance: 2, port: 5052 },
    ]);
    assert.equal(planReplicaWorkers({ total: 5, basePort: 65534 }).ok, false);
  });

  it("child env is read-only, secondary, and cannot recurse", () => {
    const env = buildReplicaEnv(
      { CONCORD_WORKERS: "4", PORT: "5050", KEEP: "yes" },
      { instance: 2, port: 5052, parentPid: 4242 },
    );
    assert.equal(env.PORT, "5052");
    assert.equal(env.CONCORD_READ_REPLICA, "1");
    assert.equal(env.CONCORD_WORKERS, "1");
    assert.equal(env.CONCORD_DISABLE_HEARTBEAT, "true");
    assert.equal(env.NODE_APP_INSTANCE, "2");
    assert.equal(env.CONCORD_REPLICA_PARENT_PID, "4242");
    assert.equal(env.KEEP, "yes");
  });

  it("per-replica heap ceiling replaces the inherited one only when set", () => {
    assert.deepEqual(
      buildReplicaExecArgv({}, ["--max-old-space-size=8192", "--expose-gc"]),
      ["--max-old-space-size=8192", "--expose-gc"],
    );
    assert.deepEqual(
      buildReplicaExecArgv({ CONCORD_REPLICA_HEAP_MB: "2048" }, ["--max-old-space-size=8192", "--expose-gc"]),
      ["--expose-gc", "--max-old-space-size=2048"],
    );
    // Space form: the value is a separate argv entry and must go too,
    // or node treats it as the entry script.
    assert.deepEqual(
      buildReplicaExecArgv({ CONCORD_REPLICA_HEAP_MB: "2048" }, ["--max-old-space-size", "8192", "--expose-gc"]),
      ["--expose-gc", "--max-old-space-size=2048"],
    );
    assert.deepEqual(
      buildReplicaExecArgv({ CONCORD_REPLICA_HEAP_MB: "2048" }, ["--max_old_space_size", "8192"]),
      ["--max-old-space-size=2048"],
    );
    // A debugger wait flag must never reach a replica: it would park
    // the child before it listens.
    assert.deepEqual(
      buildReplicaExecArgv({}, ["--inspect-brk=9229", "--inspect", "--expose-gc"]),
      ["--expose-gc"],
    );
    // Heap env is bounded, not trusted verbatim.
    assert.deepEqual(
      buildReplicaExecArgv({ CONCORD_REPLICA_HEAP_MB: "1" }, []),
      ["--max-old-space-size=256"],
    );
    assert.deepEqual(
      buildReplicaExecArgv({ CONCORD_REPLICA_HEAP_MB: "999999999" }, []),
      ["--max-old-space-size=65536"],
    );
  });

  it("parentAlive rejects a reused pid", () => {
    const alive = () => {};
    assert.equal(parentAlive(4242, "111", { killFn: alive, readStart: () => "111" }), true);
    assert.equal(parentAlive(4242, "111", { killFn: alive, readStart: () => "222" }), false);
    assert.equal(parentAlive(4242, null, { killFn: alive, readStart: () => "222", ppid: 4242 }), true);
    assert.equal(parentAlive(4242, null, { killFn: alive, readStart: () => "222", ppid: 1 }), false);
    const gone = () => { const e = new Error("gone"); e.code = "ESRCH"; throw e; };
    assert.equal(parentAlive(4242, "111", { killFn: gone, readStart: () => "111" }), false);
  });

  it("spawns, restarts with backoff, and stops children", () => {
    const spawned = [];
    const timers = [];
    const spawnFn = (cmd, args, opts) => {
      const child = new EventEmitter();
      child.pid = 1000 + spawned.length;
      child.exitCode = null;
      child.killed = false;
      child.kill = (signal) => { child.killed = true; child.killSignal = signal; };
      spawned.push({ cmd, args, opts, child });
      return child;
    };
    const handle = spawnReplicaWorkers({
      plan: [{ instance: 1, port: 5051 }],
      entry: "/srv/server.js",
      env: { CONCORD_WORKERS: "2" },
      execArgv: [],
      spawnFn,
      setTimeoutFn: (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; },
      clearTimeoutFn: () => {},
    });
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].opts.env.CONCORD_READ_REPLICA, "1");
    assert.equal(spawned[0].opts.env.PORT, "5051");
    assert.equal(handle.stats()[0].running, true);

    spawned[0].child.emit("exit", 1, null);
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 1000);
    timers[0].fn();
    assert.equal(spawned.length, 2, "child restarted after backoff");

    handle.stop();
    assert.equal(spawned[1].child.killSignal, "SIGTERM");
    spawned[1].child.emit("exit", 0, "SIGTERM");
    assert.equal(timers.length, 1, "no restart once stopping");
  });

  it("restarts after a spawn error and caps consecutive restarts", () => {
    const spawned = [];
    const timers = [];
    const logs = [];
    const spawnFn = () => {
      const child = new EventEmitter();
      child.pid = undefined;
      child.exitCode = null;
      child.killed = false;
      child.kill = () => { child.killed = true; };
      spawned.push(child);
      return child;
    };
    const handle = spawnReplicaWorkers({
      plan: [{ instance: 1, port: 5051 }],
      entry: "/srv/server.js",
      env: { CONCORD_WORKERS: "2", CONCORD_REPLICA_MAX_RESTARTS: "2" },
      execArgv: [],
      spawnFn,
      log: (level, event) => logs.push(event),
      setTimeoutFn: (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; },
      clearTimeoutFn: () => {},
    });
    // Spawn failure: 'error' fires, 'exit' may never. It still restarts,
    // and a late 'exit' for the same child must not double-schedule.
    spawned[0].emit("error", new Error("spawn ENOENT"));
    spawned[0].emit("exit", null, null);
    assert.equal(timers.length, 1, "spawn error schedules exactly one restart");
    timers[0].fn();
    assert.equal(spawned.length, 2);
    spawned[1].emit("exit", 1, null);
    assert.equal(timers.length, 2);
    timers[1].fn();
    assert.equal(spawned.length, 3);
    spawned[2].emit("exit", 1, null);
    assert.equal(timers.length, 2, "restart cap reached: no further restart");
    assert.ok(logs.includes("replica_worker_restart_cap_reached"));
    handle.stop();
  });
});
