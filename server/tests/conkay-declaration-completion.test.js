// CB-1450 line 2 — declaration completion pin.
//
// The bolted-joint family (14) and the robotics family (19) registered with
// none of the four optional declarations (regime / units / tolerance /
// screening, registry spec §8 rule 4). This pin holds the completion:
// every one of the 33 descriptors carries all four fields, the screening
// flags match what the solvers' own docs say they are, no regime string
// names another registered solver (declaration hygiene), and the fields
// ride into the envelope — the receipt — not just the registry listing.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { listSolvers, getSolver, envelope } from "../lib/conkay/physics/registry.js";

// Importing the modules registers the solvers (the census method).
import "../lib/conkay/physics/solvers/bolted-joint.js";
import "../lib/conkay/physics/solvers/joint-bolt-screening.js";
import "../lib/conkay/physics/solvers/joint-governing-check.js";
import "../lib/conkay/physics/solvers/long-term-limit-states.js";
import "../lib/conkay/physics/solvers/actuation-joint-torque.js";
import "../lib/conkay/physics/solvers/actuation-thermal-budget.js";
import "../lib/conkay/physics/solvers/dynamics-forward.js";
import "../lib/conkay/physics/solvers/dynamics-full-body-rnea.js";
import "../lib/conkay/physics/solvers/dynamics-parameter-id.js";
import "../lib/conkay/physics/solvers/gait-capture-point-reachability.js";
import "../lib/conkay/physics/solvers/gait-footstep-plan.js";
import "../lib/conkay/physics/solvers/gait-footstep-sequence-plan.js";
import "../lib/conkay/physics/solvers/gait-preview-control.js";
import "../lib/conkay/physics/solvers/gait-slope-walking.js";
import "../lib/conkay/physics/solvers/gait-swing-collision-check.js";
import "../lib/conkay/physics/solvers/humanoid-step-pipeline.js";
import "../lib/conkay/physics/solvers/kinematics-inverse-leg.js";
import "../lib/conkay/physics/solvers/kinematics-range-check.js";
import "../lib/conkay/physics/solvers/kinematics-self-collision-2d.js";
import "../lib/conkay/physics/solvers/robotics-impedance-controller.js";
import "../lib/conkay/physics/solvers/stability-dynamic.js";
import "../lib/conkay/physics/solvers/stability-pressure-distribution.js";
import "../lib/conkay/physics/solvers/stability-push-recovery.js";

const JOINT = [
  "joint.bolt-shear", "joint.bolt-bearing", "joint.bolt-tearout", "joint.bolt-tension",
  "joint.bolt-combined", "joint.gross-section", "joint.net-section", "joint.block-shear",
  "joint.bolt-group-distribution", "joint.slip-critical", "joint.prying-action",
  "joint.governing-check", "joint.bolt-screening", "joint.fatigue",
];
const ROBOTICS = [
  "actuation.joint-torque", "actuation.thermal-budget", "dynamics.forward",
  "dynamics.full-body-rnea", "dynamics.parameter-id", "gait.capture-point-reachability",
  "gait.footstep-plan", "gait.footstep-sequence-plan", "gait.preview-control",
  "gait.slope-walking", "gait.swing-collision-check", "kinematics.inverse-leg",
  "kinematics.range-check", "kinematics.self-collision-2d", "humanoid.step-pipeline",
  "robotics.impedance-controller", "stability.dynamic", "stability.pressure-distribution",
  "stability.push-recovery",
];
const ALL = [...JOINT, ...ROBOTICS];

describe("CB-1450 line 2: the 33 completed declarations", () => {
  it("every one of the 33 descriptors carries regime, units, tolerance and screening", () => {
    const byId = new Map(listSolvers().map((s) => [s.id, s]));
    for (const id of ALL) {
      const d = byId.get(id);
      assert.ok(d, `${id} registered`);
      assert.equal(typeof d.regime, "string", `${id} regime`);
      assert.ok(d.regime.length > 20, `${id} regime is a stated envelope, not a token`);
      assert.equal(typeof d.units?.inputs, "string", `${id} units.inputs`);
      assert.equal(typeof d.units?.outputs, "string", `${id} units.outputs`);
      assert.equal(typeof d.tolerance, "string", `${id} tolerance`);
      assert.equal(typeof d.screening, "boolean", `${id} screening`);
    }
  });

  it("screening flags match what the solvers' own docs say they are", () => {
    const byId = new Map(listSolvers().map((s) => [s.id, s]));
    // AISC design checks with resistance factors are design checks.
    for (const id of ["joint.bolt-shear", "joint.bolt-bearing", "joint.bolt-tearout",
      "joint.bolt-tension", "joint.bolt-combined", "joint.gross-section",
      "joint.net-section", "joint.block-shear", "joint.bolt-group-distribution",
      "joint.slip-critical", "joint.fatigue", "joint.governing-check"]) {
      assert.equal(byId.get(id).screening, false, `${id} is a design check`);
    }
    // Prying's own method note calls itself a screening check; the screening
    // adapter screens by name and construction; the robotics family screens
    // or plans against supplied specs and models — none certifies a design.
    assert.equal(byId.get("joint.prying-action").screening, true);
    assert.equal(byId.get("joint.bolt-screening").screening, true);
    for (const id of ROBOTICS) assert.equal(byId.get(id).screening, true, `${id} screens`);
  });

  it("no regime string names another registered solver (declaration hygiene)", () => {
    const ids = listSolvers().map((s) => s.id);
    const byId = new Map(listSolvers().map((s) => [s.id, s]));
    for (const id of ALL) {
      for (const other of ids) {
        if (other === id) continue;
        assert.ok(!byId.get(id).regime.includes(other), `${id} regime names ${other}`);
      }
    }
  });

  it("the declarations ride into the envelope, not just the listing", () => {
    const solver = getSolver("joint.bolt-shear");
    const env = envelope(solver, "joint-1", { inputs: {}, outputs: {}, margins: [] },
      { runtimeMs: 0, revision: "pin", supplied: {}, ignored: [] });
    assert.equal(env.solver.regime, solver.regime);
    assert.deepEqual(env.solver.units, solver.units);
    assert.equal(env.solver.tolerance, solver.tolerance);
    assert.equal(env.solver.screening, false);
  });
});
