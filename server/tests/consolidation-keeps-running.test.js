// MEGA/HYPER consolidation died with the heartbeat: a pause the memory watchdog
// had saved by mistake kept the heartbeat from starting, and nothing said so (PR-F6).
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";
import { _pauseBackgroundWork, persistableSettings, clearMemoryPause } from "../lib/memory-pressure.js";
import { mountAdminHeartbeatRoutes } from "../lib/admin-heartbeat.js";

process.env.CONCORD_DISABLE_HEARTBEAT = "true";
process.env.CONCORD_NO_LISTEN = "true";
process.env.CONCORD_CONSOLIDATION_INTERVAL_MS = "3600000";
const { __TEST__ } = await import("../server.js");
registerServerCleanExit(() => __TEST__);
const { STATE, db, _consolidationClock: clock } = __TEST__;
const keepDtus = STATE.dtus, keepSettings = STATE.settings;

const lastRun = () => STATE.settings.consolidationLastRunAt || 0;
const save = () => JSON.parse(JSON.stringify(persistableSettings(STATE)));
const reload = (saved) => { delete STATE._memoryPausedFeatures; STATE.settings = saved; };
before(() => assert.equal(typeof clock, "function", "consolidation has a clock of its own"));
beforeEach(() => {
  delete process.env.CONCORD_CONSOLIDATION_ON_LOW_MEMORY; delete process.env.CONCORD_LOW_MEMORY_HOST;
  delete STATE._memoryPausedFeatures;
  STATE.settings = { ...keepSettings, heartbeatEnabled: true, consolidationLastRunAt: 0 };
  delete STATE.settings.heartbeatSwitchedAt;
  STATE.dtus = new Map();
  for (let i = 1; i <= 6; i++) {
    STATE.dtus.set(`tide-${i}`, {
      id: `tide-${i}`, title: `Harbor tide ledger ${i}`, tier: "regular", scope: "personal", visibility: "private", status: "active", source: "user",
      tags: ["harbor-tide", "ledger-cluster"], creator_id: "tester", core: { claims: [], definitions: [], invariants: [], examples: [] },
      cretiHuman: `Distinct piling note ${i}.`, lineage: { parents: [], children: [] }, meta: { createdBy: "tester" },
    });
  }
  db.prepare("DELETE FROM runtime_config_kv WHERE key = 'dtu.consolidation.lastRunAt'").run();
});
after(() => { STATE.dtus = keepDtus; STATE.settings = keepSettings; delete process.env.CONCORD_CONSOLIDATION_INTERVAL_MS; });

test("paused for memory: a due cycle still runs, makes a MEGA, and waits its turn after that", async () => {
  _pauseBackgroundWork(STATE);
  assert.equal(STATE.settings.heartbeatEnabled, false);
  assert.deepEqual(await clock(), { ran: true, reason: "memory_pause" });
  assert.ok(lastRun() > Date.now() - 60_000);
  assert.equal([...STATE.dtus.values()].filter((d) => d.tier === "mega").length, 1);
  assert.deepEqual(await clock(), { ran: false, reason: "not_due" });
});

test("a state saved during the pause loads with the owner's value", () => {
  _pauseBackgroundWork(STATE);
  reload(save());
  assert.equal(STATE.settings.heartbeatEnabled, true);
});

test("an off that nobody is on record for is not turned on, but consolidation runs", async () => {
  reload({ ...save(), heartbeatEnabled: false });
  assert.deepEqual(await clock(), { ran: true, reason: "unexplained" });
  assert.equal(STATE.settings.heartbeatEnabled, false);
});

test("switched off by a person: stays off, through a restart, and nothing runs", async () => {
  STATE.settings.heartbeatEnabled = false;
  clearMemoryPause(STATE, ["heartbeatEnabled"]);
  reload(save());
  assert.deepEqual(await clock(), { ran: false, reason: "switched_off" });
  assert.equal(STATE.settings.heartbeatEnabled, false);
  assert.equal(lastRun(), 0);
});

test("with the heartbeat on the governor keeps the job, and the low-memory switch still works", async () => {
  assert.equal((await clock()).reason, "governor_runs_it");
  _pauseBackgroundWork(STATE);
  process.env.CONCORD_LOW_MEMORY_HOST = "1"; process.env.CONCORD_CONSOLIDATION_ON_LOW_MEMORY = "0";
  assert.equal((await clock()).reason, "not_on_this_host");
});

test("the admin status says why it is off, when it last consolidated, and how many MEGAs there are", async () => {
  const { consolidationStatus } = await import("../lib/consolidation-clock.js");
  STATE.settings.heartbeatEnabled = false;
  await clock();
  const app = express();
  mountAdminHeartbeatRoutes(app, {
    requireRole: () => (_q, _s, next) => next(), getState: () => STATE, save() {}, clearMemoryPause, persistableSettings,
    consolidation: () => consolidationStatus(STATE, { dtus: STATE.dtus.values() }),
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => { server.once("listening", r); });
  try {
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/admin/heartbeat`, { headers: { connection: "close" } })).json();
    assert.equal(body.current, false);
    assert.equal(body.offReason, "unexplained");
    assert.equal(Date.parse(body.consolidationLastRunAt), lastRun());
    assert.deepEqual([body.mega, body.hyper, body.consolidationRuns], [1, 0, true]);
  } finally { server.close(); }
});
