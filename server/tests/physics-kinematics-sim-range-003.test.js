// server/tests/physics-kinematics-sim-range-003.test.js
//
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-physics-003, the panel-facing residue: the sibling solvers
// (kinematics-1d, kinematicsSimAdvanced in domains/physics.js) already
// refuse out-of-range input by name — pinned by
// tests/physics-solver-ranges.test.js — but the flat kinematicsSim
// handler in server.js, the one PhysicsAdvancedLab's Kinematics tab
// actually calls (last-write-wins registration), still returned
// v = 1e+300 m/s unflagged for a 300-digit initial velocity at B6's
// live walk (2026-11-29), and a non-numeric u/a sailed through as NaN
// results with ok:true. The handler now applies the same 1e12
// envelope and wording as kinematics-1d.
//
// Observed wrap shapes (probe-verified at this seat): a handler
// refusal { ok:false, error } arrives wrapped as r.result.ok /
// r.result.error; a success { ok:true, result } arrives unwrapped
// one level — r.ok true, payload at r.result.<field>.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lensRun } from "./depth/_harness.js";

describe("physics kinematicsSim — range envelope (FIX-physics-003)", () => {
  it("a 300-digit initial velocity is refused by name (the walk's case)", async () => {
    const r = await lensRun("physics", "kinematicsSim", { params: { initialVelocity: 1e300, acceleration: 3, time: 4 } });
    assert.equal(r.result.ok, false);
    assert.match(r.result.error, /initialVelocity is out of range/);
  });

  it("a non-numeric initial velocity is refused by name, not returned as NaN", async () => {
    const r = await lensRun("physics", "kinematicsSim", { params: { initialVelocity: "abc", acceleration: 3, time: 4 } });
    assert.equal(r.result.ok, false);
    assert.match(r.result.error, /initialVelocity is out of range/);
  });

  it("in-range inputs that combine out of range are refused as a solved value", async () => {
    // u = 1e6, a = 1e12, t = 1e6 — each within the cap; v = u + at ≈ 1e18.
    const r = await lensRun("physics", "kinematicsSim", { params: { initialVelocity: 1e6, acceleration: 1e12, time: 1e6 } });
    assert.equal(r.result.ok, false);
    assert.match(r.result.error, /solved finalVelocity is out of range/);
  });

  it("missing time keeps the pre-existing refusal", async () => {
    const r = await lensRun("physics", "kinematicsSim", { params: { initialVelocity: 2, acceleration: 3 } });
    assert.equal(r.result.ok, false);
    assert.match(r.result.error, /needs numeric time/);
  });

  it("the panel's default inputs still solve exactly (regression guard)", async () => {
    const r = await lensRun("physics", "kinematicsSim", { params: { initialVelocity: 2, acceleration: 3, time: 4 } });
    assert.equal(r.ok, true);
    assert.equal(r.result.finalVelocity, 14);
    assert.equal(r.result.displacement, 32);
    assert.equal(r.result.averageVelocity, 8);
  });
});
