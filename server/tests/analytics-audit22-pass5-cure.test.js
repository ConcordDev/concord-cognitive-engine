// AUDIT-22-PASS5 cure pins: bench trend/detect arithmetic shifts by
// the first value at big base too, so r², forecasts and mean stay
// true where unshifted arithmetic cancelled against the base.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure5-a" }, userId: "cure5-a" };

describe("AUDIT-22-PASS5 cure", () => {
  it("trend at 2^53 base: perfect progression r² 1, exact forecasts", async () => {
    const base = 9007199254740992; // 2^53
    const tr = await call("trendForecast", A,
      { dataPoints: [base, base + 2, base + 4, base + 6] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.equal(tr.result.slope, 2);
    assert.equal(tr.result.rSquared, 1);
    assert.deepEqual(tr.result.forecast.map((f) => f.predicted),
      [base + 8, base + 10, base + 12, base + 16, base + 20]);
  });

  it("trend at 1e16 base: imperfect fit r² 0.98, not 1", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [1e16, 1e16 + 2, 1e16 + 6, 1e16 + 8] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.equal(tr.result.rSquared, 0.98);
  });

  it("detect at 2^53 base: mean exact", async () => {
    const base = 9007199254740992; // 2^53
    const det = await call("detectAnomalies", A,
      { dataPoints: [base, base + 2, base + 4, base + 6, base + 108] });
    assert.equal(det.ok, true, JSON.stringify(det));
    assert.equal(det.result.mean, base + 24);
    assert.ok(det.result.stdDev > 42 && det.result.stdDev < 42.1,
      `stdDev ${det.result.stdDev}`);
  });
});
