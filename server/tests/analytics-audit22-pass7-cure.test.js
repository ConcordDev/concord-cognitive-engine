// AUDIT-22-PASS7 cure pins: bench slope/forecast must not cancel
// when a small point sits in or after a big-base cluster, subnormal
// imperfect trends must print true r²/forecasts (and detect stdDev
// its nearest representable value), and a huge opposite-cluster
// detect mean must not fall back to the order-dependent plain sum.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure7-a" }, userId: "cure7-a" };
const B = 9007199254740992; // 2^53
const u = Number.MIN_VALUE; // subnormal unit 5e-324

describe("AUDIT-22-PASS7 cure", () => {
  it("trend cluster then negative point: slope and forecasts true", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [B, B + 2, B + 6, B + 8, -2] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.ok(Math.abs(tr.result.slope - -1801439850948198.2) <= 0.05,
      `slope ${tr.result.slope}`);
    assert.ok(Math.abs(tr.result.forecast[1].predicted - 3.6) <= 0.05,
      `2-period forecast ${tr.result.forecast[1].predicted}`);
    assert.equal(tr.result.forecast[4].predicted, -9007199254740987);
  });

  it("trend small point inside cluster: slope exactly 2", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [B, B + 2, 1, B + 6, B + 8] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.ok(Math.abs(tr.result.slope - 2) <= 0.001, `slope ${tr.result.slope}`);
    assert.equal(tr.result.forecast[0].predicted, 7205759403792803);
    assert.equal(tr.result.forecast[4].predicted, 7205759403792815);
  });

  it("subnormal imperfect trend: r² and forecast true", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [1, 2, 4, 5, 7].map((k) => k * u) });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.ok(Math.abs(tr.result.rSquared - 75 / 76) <= 0.001,
      `r² ${tr.result.rSquared}`);
    assert.ok(Math.abs(tr.result.forecast[0].predicted / u - 8.3) <= 0.51,
      `forecast ${tr.result.forecast[0].predicted / u}u`);
  });

  it("subnormal half-mean trend: r² and forecast true", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [0, 1, 1, 2, 2, 3].map((k) => k * u) });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.ok(Math.abs(tr.result.rSquared - 361 / 385) <= 0.001,
      `r² ${tr.result.rSquared}`);
    assert.ok(Math.abs(tr.result.forecast[0].predicted / u - 3.4) <= 0.51,
      `forecast ${tr.result.forecast[0].predicted / u}u`);
    assert.ok(Math.abs(tr.result.slope / u - 0.5428571428571428) <= 0.51,
      `slope ${tr.result.slope / u}u`);
  });

  it("detect huge opposite clusters: mean true in any order", async () => {
    for (const dataPoints of [
      [8e307, 1, -8e307, 2, 3],
      [2, 8e307, 3, -8e307, 1],
      [1.7e308, 1, -1.7e308, 2, 3],
    ]) {
      const det = await call("detectAnomalies", A, { dataPoints });
      assert.equal(det.ok, true, JSON.stringify(det));
      assert.ok(Math.abs(det.result.mean - 1.2) <= 0.01,
        `mean ${det.result.mean} for ${dataPoints}`);
    }
  });

  it("detect subnormal stdDev prints nearest representable", async () => {
    for (const ks of [[0, 0, 0, 1, 1], [0, 0, 1, 1, 1]]) {
      const det = await call("detectAnomalies", A,
        { dataPoints: ks.map((k) => k * u) });
      assert.equal(det.ok, true, JSON.stringify(det));
      // True stdDev 0.49u; nearest representable is 0, never 1u.
      assert.equal(det.result.stdDev, 0, `stdDev ${det.result.stdDev / u}u`);
    }
  });
});
