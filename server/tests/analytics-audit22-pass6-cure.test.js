// AUDIT-22-PASS6 cure pins: bench trend/detect shift by a
// cluster-central (largest-magnitude) reference whenever deviations
// stay finite — a first point far from a big-base cluster, or a
// series crossing zero, must not print a cancelled mean/forecast.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure6-a" }, userId: "cure6-a" };
const B = 9007199254740992; // 2^53

describe("AUDIT-22-PASS6 cure", () => {
  it("detect first point far from cluster: mean nearest representable", async () => {
    const det = await call("detectAnomalies", A,
      { dataPoints: [1, B, B + 2, B + 4, B + 6, B + 108] });
    assert.equal(det.ok, true, JSON.stringify(det));
    // True mean 7505999378950846.83; nearest representable ends 847.
    assert.equal(det.result.mean, 7505999378950847);
  });

  it("detect negative small point then cluster: mean exact", async () => {
    const det = await call("detectAnomalies", A,
      { dataPoints: [-2, B, B + 2, B + 4, B + 6, B + 108] });
    assert.equal(det.ok, true, JSON.stringify(det));
    assert.equal(det.result.mean, 7505999378950846);
  });

  it("detect opposite big clusters: small mean survives", async () => {
    const det = await call("detectAnomalies", A,
      { dataPoints: [B, B + 2, -B, -B - 2, 3] });
    assert.equal(det.ok, true, JSON.stringify(det));
    assert.equal(det.result.mean, 0.6);
  });

  it("trend cluster then negative point: forecast true within spacing", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [B, B + 2, B + 6, B + 8, -2] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.ok(Math.abs(tr.result.forecast[0].predicted - 1801439850948201.8) <= 0.25,
      `forecast ${tr.result.forecast[0].predicted}`);
  });
});
