// CK-SR-03 pin: the law library v1 (Sentinel plan SS2.4 + SR
// table). Plan pin: a hand-calculated case per law, from its cited
// source. On the pre-fix tree proof/laws.js does not exist -- the
// tests below fail there.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LAWS, LAW_EVALUATORS, lawById } from "../lib/conkay/proof/laws.js";
import { createProofVerifier } from "../lib/conkay/proof/verify.js";

const near = (a, b, tol) => Math.abs(a - b) <= tol;

describe("CK-SR-03 law library: one hand case per law", () => {
  it("every law carries a statement, a citation and a bound with an evaluator", () => {
    assert.deepEqual(Object.keys(LAWS).sort(), ["actuator.torque", "battery.range", "carnot.efficiency", "energy.topSpeed", "specificStrength.breakingLength", "squareCube.maxScale", "tyre.maxSpeed"]);
    for (const [id, law] of Object.entries(LAWS)) {
      assert.ok(law.statement.length > 20 && law.source.length > 10, `${id} is cited`);
      assert.equal(typeof LAW_EVALUATORS[law.bound.expression], "function");
      assert.equal(lawById(id), law);
    }
  });

  it("energy.topSpeed: 100 kW against rho 1.225, CdA 0.6 -> ~64.8 m/s ((2P/rho CdA)^(1/3))", () => {
    const v = LAWS["energy.topSpeed"].evaluate({ powerW: 100_000, rhoKgM3: 1.225, cdA: 0.6 });
    assert.ok(near(v.lo ?? v, 64.8, 0.1), `got ${v.lo ?? v}`);
  });

  it("battery.range: 1200 kg x 250 Wh/kg / 200 Wh/km = 1500 km exactly", () => {
    const r = LAWS["battery.range"].evaluate({ massKg: 1200, specEnergyWhKg: 250, consumptionWhKm: 200 });
    assert.equal(r.lo ?? r, 1500);
  });

  it("specificStrength.breakingLength: 6061-T6 (276 MPa, 2700 kg/m3) -> ~10,424 m (Ashby)", () => {
    const l = LAWS["specificStrength.breakingLength"].evaluate({ sigmaYPa: 276e6, rhoKgM3: 2700, g: 9.80665 });
    assert.ok(near(l.lo ?? l, 10_424, 3), `got ${l.lo ?? l}`);
  });

  it("actuator.torque: 2 kg at a 35 Nm/kg library ceiling = 70 Nm", () => {
    const t = LAWS["actuator.torque"].evaluate({ massKg: 2, torqueDensityNmKg: 35 });
    assert.equal(t.lo ?? t, 70);
  });

  it("squareCube.maxScale: base stress 50 MPa against a 200 MPa allowable -> scale 4 (Galileo)", () => {
    const s = LAWS["squareCube.maxScale"].evaluate({ sigmaAllowPa: 200e6, sigmaBasePa: 50e6 });
    assert.equal(s.lo ?? s, 4);
  });

  it("carnot.efficiency: 600 K / 300 K -> 0.5 exactly", () => {
    const e = LAWS["carnot.efficiency"].evaluate({ tHotK: 600, tColdK: 300 });
    assert.equal(e.lo ?? e, 0.5);
  });

  it("tyre.maxSpeed: the bound is the rating itself, and a 400 mph requirement against a V-rated (240 km/h) best tyre verifies as a proof", () => {
    const t = LAWS["tyre.maxSpeed"].evaluate({ tyreRatingKmh: 240 });
    assert.equal(t.lo ?? t, 240);
    const verify = createProofVerifier(LAW_EVALUATORS);
    const proof = {
      law: { id: "tyre.maxSpeed", statement: LAWS["tyre.maxSpeed"].statement, source: "the best library tyre's datasheet (V rating, 240 km/h)" },
      requirement: { id: "requirement.topSpeed", value: 643.738, unit: "km/h" },
      freeVariables: [{ id: "cdA", domain: [0.4, 0.9], source: "the body's drag area choices" }],
      constants: [{ id: "tyreRatingKmh", status: "sourced", value: 240, source: "the tyre manufacturer's datasheet for the exact tyre" }],
      bound: { expression: "tyre.maxSpeed", evaluatedAtOptimisticCorner: 240, unit: "km/h", monotone: { cdA: "increasing" } },
      margin: -403.738,
      argument: "monotone",
      requirementOptions: [{ change: "relax requirement.topSpeed to 240 km/h", makesFeasible: true, applied: false }],
    };
    const out = verify(proof);
    assert.equal(out.ok, true, out.reason);
    assert.ok(near(out.margin, -403.738, 1e-6));
  });
});
