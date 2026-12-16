// tests/conkay-vessel-axial-stress.test.js
//
// wallStress's axial stress in a closed cylinder is the end-cap force balance
// p·πa² = σz·π(b² − a²), i.e. σz = p a²/(b² − a²) (Lamé's axial term; Shigley's
// Mechanical Engineering Design, 10th ed., §3-13, closed ends). The thin-wall
// branch used the mean-radius p·r/(2t), which is 5 % high at t/r = 0.05 and
// 10 % high at t/r = 0.10 (found by the published-benchmark suite,
// tests/conkay/validation/pressure-vessel.cases.js).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { wallStress, lame } from "../lib/conkay/knowledge/pressure-vessel.js";

const p = 10e6, a = 0.1;

describe("vessel wall: axial stress is the closed-end force balance in both branches", () => {
  for (const t of [0.001, 0.005, 0.01, 0.025]) {
    it(`t/r = ${t / a}: σz = p a²/(b² − a²)`, () => {
      const b = a + t, exact = (p * a * a) / (b * b - a * a);
      const s = wallStress({ p, innerRadius: a, thickness: t });
      assert.ok(Math.abs(s.axial - exact) <= 1e-9 * exact, `${s.method}: ${s.axial} vs ${exact}`);
      assert.ok(Math.abs(s.axial - lame({ p, a, b }).axial) <= 1e-9 * exact);
    });
  }
  it("the axial force it implies balances the pressure on the end cap", () => {
    const t = 0.008, b = a + t, s = wallStress({ p, innerRadius: a, thickness: t });
    assert.ok(Math.abs(s.axial * Math.PI * (b * b - a * a) - p * Math.PI * a * a) <= 1e-6 * p * Math.PI * a * a);
  });
  it("the hoop stress is unchanged (mean-radius thin wall)", () => {
    assert.equal(wallStress({ p, innerRadius: a, thickness: 0.005 }).hoop, (p * (a + 0.0025)) / 0.005);
  });
});
