// The real server's whole job list: every job has a group, and no tick is crowded.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.CONCORD_NO_LISTEN = "true";
process.env.CONCORD_DISABLE_HEARTBEAT = "true";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "job-clocks-"));
process.env.DATA_DIR = dir;
process.env.DB_PATH = path.join(dir, "t.db");

describe("the real job list", () => {
  let reg, jobs;
  before(async () => {
    await import("../server.js");
    reg = await import("../emergent/heartbeat-registry.js");
    jobs = reg.listHeartbeatModules();
  });
  after(() => { setTimeout(() => process.exit(process.exitCode || 0), 200).unref(); });

  it("every job belongs to a group, so none can start by surprise", () => {
    assert.ok(jobs.length > 150, `${jobs.length} jobs`);
    assert.deepEqual(jobs.filter((j) => !j.group).map((j) => j.id), []);
  });

  it("the busiest tick drops from nearly every job to a couple of dozen", () => {
    const lined = Math.max(...Array.from({ length: 2880 }, (_, i) => jobs.filter((j) => (i + 1) % j.frequency === 0).length));
    assert.ok(lined > jobs.length * 0.9, `unspread, ${lined} of ${jobs.length} land together`);
    const plan = reg.spreadHeartbeats();
    assert.ok(plan.busiestTick <= 24, JSON.stringify(plan));
    assert.ok(plan.busiestTick <= plan.averageTick * 1.5, JSON.stringify(plan));
  });

  it("every frequency divides the lap the plan is worked out over", () => {
    assert.deepEqual(reg.listHeartbeatModules().filter((j) => 14_400 % j.frequency !== 0).map((j) => `${j.id}:${j.frequency}`), []);
  });

  it("jobs that read Concord's own code are marked heavy, so a small machine skips them", () => {
    const heavy = jobs.filter((j) => j.cost === "cpu").map((j) => j.id).sort();
    assert.deepEqual(heavy, ["code-substrate-refresh", "detectors-sweep", "pce-improvement-cycle", "reflex-architectural-drift",
      "reflex-dependency-entropy", "reflex-scaling-pressure", "reflex-unsafe-expansion", "repo-graph-cycle"]);
  });

  it("the world step runs once: no job repeats it", () => {
    const ids = jobs.map((j) => j.id);
    assert.ok(ids.includes("world-kernel"));
    for (const id of ["superorganism-coordinator", "organ-fleet-tick", "world-organism-tick", "symbiosis-coupling"]) assert.ok(!ids.includes(id), id);
  });

  it("the pairs that hand data over share a tick", () => {
    const by = Object.fromEntries(reg.listHeartbeatModules().map((j) => [j.id, j]));
    for (const [reader, writer] of [["npc-knowledge-bridge", "social-npc-bridge"], ["lattice-breakthrough-pass", "lattice-drift-scan"]]) {
      assert.equal(by[reader].phase % by[writer].frequency, by[writer].phase, reader);
    }
  });
});
