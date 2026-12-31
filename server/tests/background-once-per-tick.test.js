// On the real server: starters are made once, and whole-system scans run once a tick, not once per citizen.
//   cd server && node --test tests/background-once-per-tick.test.js
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.CONCORD_LOW_MEMORY_HOST = "0";
// Its own database, and no internet: a real tick would otherwise wait on model and feed servers.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "once-per-tick-"));
process.env.DATA_DIR = dir;
process.env.DB_PATH = path.join(dir, "t.db");
globalThis.fetch = async () => { throw new Error("offline in this test"); };
const { __TEST__ } = await import("../server.js");
const { STATE, governorTick } = __TEST__;
registerServerCleanExit(() => __TEST__);
const presenceIdle = await import("../lib/presence-idle.js");
const drift = await import("../emergent/drift-monitor.js");
const { STARTER_CITIZENS } = await import("../emergent/starter-citizens.js");
const { getEmergentState } = await import("../emergent/store.js");

const off = ["autogenEnabled", "dreamEnabled", "evolutionEnabled", "synthEnabled"];
before(() => { STATE.settings.heartbeatEnabled = true; for (const k of off) STATE.settings[k] = false; });
after(() => { delete process.env.CONCORD_LOW_MEMORY_HOST; });

test("the server made the starters once, under their fixed ids", () => {
  const es = getEmergentState(STATE);
  for (const s of STARTER_CITIZENS) {
    const same = [...es.emergents.values()].filter((e) => e.name === s.name);
    assert.deepEqual(same.map((e) => e.id), [s.id]);
  }
});

test("200 citizens, one drift scan a tick", async () => {
  const es = getEmergentState(STATE);
  for (let i = 0; i < 200; i++) es.emergents.set(`em_t${i}`, { id: `em_t${i}`, name: `t${i}`, role: "builder", active: true, scope: ["*"] });
  const scans = () => drift.getDriftMetrics(STATE).metrics?.totalScans ?? es._driftMonitor?.metrics.totalScans ?? 0;
  const before = scans();
  presenceIdle.markActivity({ authed: true });
  const r = await governorTick("boot");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(scans() - before, 1);
});
