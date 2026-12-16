// Desert F-cycle-5 pin: the field water-budget loss must derive
// visibly from its displayed inputs. The loss caps effective
// evaporation at 1.5x rainfall; the result now surfaces the
// effective evaporation and the basis sentence so 375,000 m3/yr
// (375 mm effective from 2000 mm potential over 100 ha) reads as a
// derivation, not an unexplained figure.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDesertActions from "../domains/desert.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, data) {
  const fn = ACTIONS.get(`desert.${name}`);
  if (!fn) throw new Error(`desert.${name} not registered`);
  return fn({ actor: { userId: "user_a" }, userId: "user_a" }, { id: null, data, meta: {} }, {});
}

before(() => {
  globalThis._concordSTATE = globalThis._concordSTATE || {};
  registerDesertActions(register);
});

describe("desert waterBudget derivation surface", () => {
  it("capped case names the 1.5x rainfall cap and effective evaporation", () => {
    const r = call("waterBudget", { annualRainfallMm: 250, evaporationMm: 2000, areaHectares: 100 });
    assert.equal(r.ok, true);
    assert.equal(r.result.waterLoss, "375000 m³/year");
    assert.equal(r.result.effectiveEvaporation, "375 mm");
    assert.match(r.result.lossBasis, /capped at 1\.5× rainfall \(250 mm\)/);
  });

  it("uncapped case names evaporation below the cap", () => {
    const r = call("waterBudget", { annualRainfallMm: 800, evaporationMm: 600, areaHectares: 10 });
    assert.equal(r.ok, true);
    assert.equal(r.result.effectiveEvaporation, "600 mm");
    assert.match(r.result.lossBasis, /below the 1\.5× rainfall cap/);
  });
});
