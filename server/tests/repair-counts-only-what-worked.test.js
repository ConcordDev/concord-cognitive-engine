// The cortex recorded 1,449 repair successes and no failures, most of them for
// "clearing stuck sessions" when there were none, in answer to HTTP 503s and
// 403s (PR-C4). A repair counts once the error is seen to have stopped.
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import * as cortex from "../emergent/repair-cortex.js";
import * as governor from "../lib/background-governor.js";

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const savedState = globalThis._concordSTATE, savedMode = process.env.CONCORD_BG_GOVERNOR;
let db, sessions;
before(async () => { db = new Database(":memory:"); await runMigrations(db); });
beforeEach(() => {
  process.env.CONCORD_REPAIR_VERIFY_MINUTES = "15";
  process.env.CONCORD_BG_GOVERNOR = "enforce";
  db.exec("DELETE FROM repair_history; DELETE FROM repair_knowledge");
  sessions = new Map();
  globalThis._concordSTATE = { sessions, dtus: new Map(), sovereignAlerts: [] };
  cortex.configureRepairPersistence(db);
  governor._resetGovernorForTest({});
});
after(() => { cortex.configureRepairPersistence(null); globalThis._concordSTATE = savedState; delete process.env.CONCORD_REPAIR_VERIFY_MINUTES; if (savedMode === undefined) delete process.env.CONCORD_BG_GOVERNOR; else process.env.CONCORD_BG_GOVERNOR = savedMode; db.close(); });

const stick = () => sessions.set(`s${sessions.size}`, { _processing: true, _processingStarted: Date.now() - 600_000 });
const fire = (message, times = 3, context = "chat") => { for (let i = 0; i < times; i++) cortex.observe(new Error(message), context); };
/** Teach the cortex that clearing sessions fixes `message`, the way it had learned it. */
const learn = (message) => { cortex.addToRepairMemory(message, { executor: "clear_stuck_sessions", context: {} }); cortex.recordRepairSuccess(message); };
const knowledge = (message) => db.prepare("SELECT success_count AS ok, failure_count AS bad, fix_description AS fix FROM repair_knowledge WHERE symptoms = ?").get(message);
const attempts = (message) => db.prepare("SELECT repair_option_used AS executor, success, verified FROM repair_history WHERE symptoms = ? ORDER BY rowid").all(JSON.stringify([message]));

test("clearing no stuck sessions is not a success, and the success count stays put", async () => {
  assert.deepEqual(await cortex.EXECUTORS.clear_stuck_sessions.execute(), { success: false, reason: "nothing_cleared", clearedSessions: 0 });
  const m = "chat turn never finished (a)";
  learn(m); fire(m);
  await cortex.forceRepairCycle();
  assert.equal(knowledge(m).ok, 1);
  assert.equal(knowledge(m).bad, 1);
  assert.deepEqual(attempts(m), [{ executor: "clear_stuck_sessions", success: 0, verified: 1 }]);
});

test("a repair whose error fires again is recorded as a failure", async () => {
  const m = "chat turn never finished (b)";
  learn(m); stick(); fire(m);
  await cortex.forceRepairCycle();
  assert.equal(sessions.get("s0")._processing, false, "it did clear the session");
  assert.equal(knowledge(m).ok, 1, "which is not yet a success");
  assert.deepEqual(attempts(m), [{ executor: "clear_stuck_sessions", success: 0, verified: 0 }]);
  fire(m, 1);
  assert.deepEqual([knowledge(m).ok, knowledge(m).bad], [1, 1]);
  assert.deepEqual(attempts(m), [{ executor: "clear_stuck_sessions", success: 0, verified: 1 }]);
});

test("a repair whose error stays quiet is a success, once", async () => {
  process.env.CONCORD_REPAIR_VERIFY_MINUTES = "0.0005"; // 30 ms
  const m = "chat turn never finished (c)";
  learn(m); stick(); fire(m);
  await cortex.forceRepairCycle();
  await wait(60);
  await cortex.forceRepairCycle();
  await cortex.forceRepairCycle();
  assert.deepEqual([knowledge(m).ok, knowledge(m).bad], [2, 0]);
  assert.deepEqual(attempts(m), [{ executor: "clear_stuck_sessions", success: 1, verified: 1 }]);
});

test("a 503 slows background work instead, and the old lesson is retired", async () => {
  const m = "503 /api/tutorial/first-cycle Error: busy fp=ab12";
  learn(m); stick(); fire(m, 3, "http_503:/api/tutorial/first-cycle");
  assert.equal(cortex.lookupRepairMemory(m), null);
  assert.match(knowledge(m).fix, /"deprecated"/);
  await cortex.forceRepairCycle();
  assert.equal(sessions.get("s0")._processing, true, "nobody's chat was touched");
  assert.deepEqual(attempts(m).map((a) => a.executor), ["slow_background_work"]);
  assert.equal(governor.getGovernorStatus().breaker.state, "open");
  assert.equal(knowledge(m).ok, 1);
  fire(m, 3, "http_503:/api/tutorial/first-cycle");
  await cortex.forceRepairCycle();
  assert.equal(attempts(m).length, 1, "already paused, so nothing to try");
});

test("a 403 is recorded and raised to a person once, never repaired", async () => {
  const m = "burst 403 x10 /mcp/call fp=cd34";
  learn(m); stick();
  for (let i = 0; i < 2; i++) { fire(m, 3, "http_burst_403:/mcp/call"); await cortex.forceRepairCycle(); }
  assert.equal(sessions.get("s0")._processing, true);
  assert.deepEqual(attempts(m).map((a) => [a.executor, a.success]), [["none", 0], ["none", 0]]);
  assert.equal(globalThis._concordSTATE.sovereignAlerts.length, 1);
});

test("an executor that never helps is left alone after three tries", async () => {
  const m = "chat turn never finished (d)";
  for (let i = 0; i < 312; i++) learn(m); // what production had on record
  for (let i = 0; i < 6; i++) { fire(m); await cortex.forceRepairCycle(); }
  assert.equal(attempts(m).length, 3);
  assert.equal(cortex.lookupRepairMemory(m), null);
});

test("the other executors say when they changed nothing", async () => {
  Object.assign(globalThis._concordSTATE, { dtuIndex: [], shadowDtus: new Map(), logs: [], auditLog: [] });
  for (const name of ["rebuild_dtu_index", "reset_autogen_stall", "evict_old_sessions", "cap_shadow_dtus", "cap_log_arrays"]) {
    const r = await cortex.EXECUTORS[name].execute({});
    assert.equal(r.success, false, name);
    assert.match(r.reason, /nothing|already/, name);
  }
});
