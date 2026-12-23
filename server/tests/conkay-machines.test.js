// Whole machines, not brackets: a kart, a drone, a gearbox, a robot arm and a wind turbine, each a
// full plan with real parts on real joints. Every one must compile, hang together and be solved.
// Where CalculiX is installed (CONKAY_ENGINE_CALCULIX_BIN) the metal itself is solved too.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { checkBuild } from "../lib/conkay/build/index.js";
import { solidStressJobs, solidStress, solidEngineReady } from "../lib/conkay/build/solid-stress.js";
import { buildReport } from "../lib/conkay/build/report.js";
import { MACHINES, kart, robotArm } from "./fixtures/conkay-machines.mjs";

const live = solidEngineReady();
// the frame checks alone; the solid solve is its own test below
const check = (ir) => checkBuild(ir, { text: "", plan: {}, deepMs: 1 });

describe("whole machines", { concurrency: 2 }, () => {
  for (const [name, make] of Object.entries(MACHINES)) {
    test(`${name}: every part is drawn, joined and checked`, async () => {
      const ir = make(), r = await check(ir);
      assert.ok(r.ok, JSON.stringify(r).slice(0, 400));
      assert.equal(r.report.verdict, "passes_checked", r.report.headline);
      assert.equal(r.artifact.partRanges.length, ir.nodes.length - 1);
      assert.deepEqual(r.report.layout?.loose ?? [], [], "a part floats free");
      const [job] = solidStressJobs(r.session);
      assert.equal(job.reason, undefined);
      const framed = new Set(ir.nodes[0].props.frameModel.members.map((m) => m.part));
      for (const id of framed) assert.ok(job.request.parts.some((p) => p.id === id), `${id} is missing from the solid model`);
    });

    test(`${name}: the metal itself carries the loads`, { skip: live ? false : "CalculiX is not installed" }, async () => {
      const r = await check(make());
      const d = await solidStress(r.session);
      assert.equal(d.status, "done", JSON.stringify(d.frames));
      assert.equal(d.frames.length, 1);
      assert.equal(d.frames[0].reason, undefined);
      assert.ok(d.rows.length > 0);
      for (const row of d.rows) assert.ok(row.demand > 0 && row.demand < row.capacity, `${row.part} ${row.demand} vs ${row.capacity}`);
    });
  }

  test("a kart frame that is too thin fails, on the rails that carry the driver", async () => {
    const r = await check(kart(32, 2));
    assert.equal(r.report.verdict, "fails");
    const failed = r.report.checked.filter((c) => !c.pass);
    assert.ok(failed.length && failed.every((c) => /RAIL/.test(c.check)), JSON.stringify(failed.map((c) => c.check)));
  });

  test("housings that hold a joint together are part of the solid model; the rest are not", async () => {
    const jobs = solidStressJobs((await check(robotArm())).session);
    assert.deepEqual(jobs[0].connectors.sort(), ["elbow motor", "shoulder motor"]);
    assert.ok(!jobs[0].request.parts.some((p) => p.id === "GRIPPER"));
  });
});

describe("a solid answer that cannot be right is not reported", () => {
  const fake = (session, make) => solidStress(session, { ready: true, run: async (_e, _op, req) => make(req) });

  test("a solve that did not balance is a reason, never a stress", async () => {
    const { session } = await check(robotArm());
    const d = await fake(session, () => ({ status: "PASS", outputs: { refused: "the solve did not balance: the loads do 1 mJ of work but the metal stores 900 mJ" } }));
    assert.equal(d.rows.length, 0);
    assert.match(d.frames[0].reason, /did not balance/);
  });

  test("parts that barely touch are named by joint, with what to add, and an over-stressed one fails", async () => {
    const { session } = await check(robotArm());
    const deep = await fake(session, (req) => ({ status: "PASS", outputs: { cases: req.cases.map((c) => ({
      id: c.id, joints: Object.fromEntries(req.joints.map((j) => [j.id, [0, 0, -0.5, 0, 0, 0]])),
      parts: Object.fromEntries(req.parts.map((p) => [p.id, { away: { value: 5e8, at: [0, 0, 0] }, peak: null }])),
    })) } }));
    const rep = buildReport(session, { text: "", plan: {}, deep });
    assert.equal(rep.verdict, "fails");
    assert.match(rep.deepCheck.frames[0].notes.join("\n"), /joint WRIST moves .*barely touch.*hub, housing or gusset/);
  });
});
