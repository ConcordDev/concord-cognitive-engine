// The wall check used to report a shear-only ratio near 80 for a wall whose
// bending ratio is about 4. These pin both checks against a hand calculation.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reinforcedConcreteWall as wall } from "../lib/compute/engineering-compute.js";

const BASE = { windMph: 110, wallHeightFt: 10, wallThicknessIn: 8, concreteFc: 4000, rebarSpacingIn: 12, rebarSize: 5 };
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

describe("reinforcedConcreteWall", () => {
  it("matches the hand calculation and bending governs", () => {
    const r = wall(BASE);
    // Kz 0.849 (15 ft, exposure C); p = 0.00256(0.849)(0.85)(110²)(0.85)(1.4) = 26.6 psf
    near(r.windPressurePsf, 26.6, 0.1);
    // Mu = 26.6(10²)/2 = 1,330 ft-lb/ft
    near(r.momentDemandFtLbPerFt, 1330, 5);
    // As 0.31, a = 0.31(60)/(0.85·4·12) = 0.456 in, φMn = 0.9(18.6)(4 − 0.228)/12 = 5.26 ft-kip
    near(r.momentCapacityFtLbPerFt, 5262, 5);
    // ρw 0.00646, φVc = 0.75(8)(0.00646^⅓)(63.2)(12)(4) = 3.39 kips
    near(r.shearCapacityLbPerFt, 3392, 10);
    assert.equal(r.governs, "bending");
    near(r.value, 3.96, 0.01);
  });

  it("closer bars add bending strength and never add shear steel", () => {
    const r = wall({ ...BASE, rebarSpacingIn: 6 });
    assert.ok(r.bendingRatio > 1.8 * wall(BASE).bendingRatio);
    assert.ok(r.shearRatio < 1.3 * wall(BASE).shearRatio);
  });

  it("says when a wall fails", () => {
    const r = wall({ ...BASE, wallHeightFt: 24, windMph: 150 });
    assert.ok(r.value < 1);
    assert.match(r.warnings[0], /fails in bending/);
  });

  it("holding the top cuts the moment to a quarter", () => {
    near(wall({ ...BASE, wallSupport: "supported" }).momentDemandFtLbPerFt * 4, wall(BASE).momentDemandFtLbPerFt, 1e-6);
  });

  it("bars at the tension face are deeper, so the wall is stronger", () => {
    assert.ok(wall({ ...BASE, rebarPlacement: "tension-face" }).momentCapacityFtLbPerFt > wall(BASE).momentCapacityFtLbPerFt);
  });

  it("flags thin steel and wide spacing", () => {
    const w = wall({ ...BASE, rebarSize: 3, rebarSpacingIn: 24 }).warnings.join(" ");
    assert.match(w, /less vertical steel/);
    assert.match(w, /further apart/);
  });

  it("refuses what it can't check", () => {
    assert.match(wall({ ...BASE, windMph: 0 }).error, /windMph/);
    assert.match(wall({ ...BASE, wallThicknessIn: 3 }).error, /too thin/);
    assert.match(wall({ ...BASE, rebarSize: 8, rebarSpacingIn: 3 }).error, /too much steel/);
    assert.match(wall({ ...BASE, rebarSize: 14 }).error, /rebarSize/);
    assert.match(wall({ ...BASE, windExposure: "Z" }).error, /windExposure/);
  });
});
