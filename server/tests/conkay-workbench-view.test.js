// server/tests/conkay-workbench-view.test.js
//
// Workbench v0, the view and the assembly edit API (HANDOFF-3 A1), on the screening car. Split out of
// conkay-workbench.test.js so each file stays inside the runner's per-file timeout.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { knobsOf } from "../lib/conkay/chat/what-if.js";
import { workbenchView, explainCheck, assemblySnapshot, fitCheckDiff } from "../lib/conkay/chat/workbench.js";
import { conversation } from "./lib/conkay-workbench-fixture.js";

describe("the view", () => {
  let view;
  before(async () => { view = workbenchView(await conversation(140)); });
  it("knobs with their options, the graph from the engine's reads, a receipt per run", () => {
    const motor = view.knobs.find((k) => k.variable === "motorId");
    assert.ok(motor.options.includes("motor.cascadia.im-225-dz") && motor.options.includes("motor.cascadia.im-375-dz"));
    assert.equal(motor.value, "motor.cascadia.im-225-dz");
    assert.equal(view.checks.length, view.graph.nodes.filter((n) => n.kind === "run").length);
    for (const e of view.graph.edges) assert.ok(view.graph.nodes.some((n) => n.id === e.from) && view.graph.nodes.some((n) => n.id === e.to), JSON.stringify(e));
    const acc = view.graph.nodes.find((n) => n.id === "vehicle.acceptance@VEH");
    const req = view.graph.nodes.find((n) => n.id === "requirement.check@REQ_topSpeed");
    assert.ok(acc.depth > req.depth, "acceptance reads the requirement checks, so it sits after them");
  });
  it("the explanation substitutes the receipt's own numbers", () => {
    const c = view.checks.find((x) => x.runId === "requirement.check@REQ_topSpeed");
    const m = c.margins[0];
    assert.match(c.explanation, new RegExp(`utilization = demand / capacity = ${+m.demand.toPrecision(5)} m/s / ${+m.capacity.toPrecision(5)} m/s`));
    assert.match(c.explanation, /not physical validation/);
    assert.ok(c.solver.id && c.solver.version && c.inputHash);
    const battery = view.checks.find((x) => x.runId === "vehicle.traction-battery@VEH");
    assert.ok(battery.sources.some((u) => /molicel/.test(u)), "the cell data sheet is linked");
  });
  it("a NOT_COMPUTED run says why, never a number", () => {
    const text = explainCheck({ status: "NOT_COMPUTED", reason: "needs the CAD body", solver: { method: "m" }, margins: [] });
    assert.match(text, /Not computed: needs the CAD body/);
    assert.equal(/utilization/.test(text), false);
  });
});

describe("the assembly edit API (HANDOFF-3 A1)", () => {
  let conv;
  before(async () => { conv = await conversation(140); });
  const graph = () => conv.current.final.session.engine.graph;

  it("the driving-parameter knobs are declared with bounds, step, unit and source, valued from the design itself", () => {
    const ks = new Map(knobsOf(conv).map((k) => [k.variable, k]));
    const veh = graph().node("VEH");
    const dc = veh.props.vehicle.packaging.designChoices;
    for (const v of ["wheelbaseM", "frontTrackM", "rearTrackM", "rideHeightM", "seatHPointXM", "seatHPointZM"]) {
      const k = ks.get(v);
      assert.ok(k, v);
      assert.ok(Array.isArray(k.bounds) && k.bounds[0] < k.value && k.value < k.bounds[1], `${v} value inside its bounds`);
      assert.ok(k.step > 0 && k.unit === "m" && typeof k.source === "string" && k.source.length > 10, `${v} declared`);
    }
    assert.equal(ks.get("wheelbaseM").value, Math.round((veh.props.vehicle.rearAxleX - veh.props.vehicle.frontAxleX) * 1e4) / 1e4);
    assert.equal(ks.get("rideHeightM").value, dc.floorZ.value);
    assert.equal(ks.get("seatHPointZM").value, Math.round((dc.floorZ.value + dc.h30.value) * 1e4) / 1e4);
  });

  it("a wheelbase change re-runs assembly.vehicle and package.*, moves the rear axle and its tyres, and undo restores the receipt exactly", async () => {
    const r = await conv.setKnob("wheelbaseM", 2.8);
    assert.equal(r.kind, "parameter");
    assert.ok(r.ok);
    assert.ok(r.diff.rerun.includes("assembly.vehicle@VEH"), JSON.stringify(r.diff.rerun));
    assert.ok(r.diff.rerun.some((id) => id.startsWith("package.")), JSON.stringify(r.diff.rerun));
    assert.equal(graph().node("VEH").props.vehicle.rearAxleX, 3.8);
    assert.equal(graph().node("TIRE_RL").position.x, 3.8);
    assert.equal(graph().node("TIRE_RR").position.x, 3.8);
    const snap = assemblySnapshot(conv);
    const wb = snap.compact.components.find((c) => c.id === "BODY_SHELL").parameters.find((p) => p.id === "wheelbase");
    assert.equal(wb.value, 2.8, "the solved assembly reports the new wheelbase");
    const u = await conv.undo();
    assert.equal(u.matches, true, "undo restores the prior assembly exactly (same receipt)");
    assert.equal(graph().node("VEH").props.vehicle.rearAxleX, 4.019);
  });

  it("the fit-check diff lists the flipped checks: the H-point moved forward eats the footwell clearance", async () => {
    // the compiler derived ahpX as the smallest heel point at which the foot boxes clear the front tyres'
    // steering sweep, so moving the H-point forward must flip wheel-footwell pass -> fail
    const before = assemblySnapshot(conv);
    const cur = knobsOf(conv).find((k) => k.variable === "seatHPointXM").value;
    const r = await conv.setKnob("seatHPointXM", Math.round((cur - 0.275) * 1e4) / 1e4);
    assert.equal(r.kind, "parameter");
    const after = assemblySnapshot(conv);
    assert.deepEqual(fitCheckDiff(before.checks, after.checks), [{ id: "wheel-footwell", from: "pass", to: "fail" }]);
    await conv.undo();
  });

  it("validation: out of bounds, an impossible H30 and an unknown variable are invalid_input; a locked knob refuses", async () => {
    const revs = conv.revisions.length;
    const oob = await conv.setKnob("wheelbaseM", 9);
    assert.equal(oob.kind, "error");
    assert.equal(oob.error, "invalid_input");
    assert.equal(oob.field, "wheelbaseM");
    assert.equal(oob.reason, "out_of_range");
    assert.match(oob.message, /2\.4\.\.3\.6/);
    const unk = await conv.setKnob("spoilerM", 1);
    assert.equal(unk.error, "invalid_input");
    assert.equal(unk.reason, "unknown_variable");
    const hg = await conv.setKnob("seatHPointZM", 0.6);
    assert.equal(hg.error, "invalid_input");
    assert.equal(hg.reason, "out_of_range");
    assert.match(hg.message, /H30/);
    assert.equal(conv.revisions.length, revs, "a refused edit applies nothing");
    assert.equal(conv.lock("wheelbaseM").ok, true);
    const lk = await conv.setKnob("wheelbaseM", 2.8);
    assert.equal(lk.kind, "locked");
    assert.match(lk.note, /is locked/);
    conv.unlock("wheelbaseM");
  });

  it("fitCheckDiff reports flipped, appeared and vanished checks", () => {
    assert.deepEqual(
      fitCheckDiff([{ id: "a", status: "pass" }, { id: "b", status: "pass" }], [{ id: "a", status: "fail" }, { id: "c", status: "warn" }]),
      [{ id: "a", from: "pass", to: "fail" }, { id: "b", from: "pass", to: null }, { id: "c", from: null, to: "warn" }],
    );
    assert.deepEqual(fitCheckDiff(null, null), []);
  });
});
