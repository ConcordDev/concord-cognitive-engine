// AUDIT-22-PASS8 cure pins: the plain-sum overflow gate made the
// exact bench mean order-dependent (clustered huge-opposite series
// refused though mean/stdDev are finite) and refused a constant
// 1e308 detect whose exact mean/stdDev print true; trend crashed
// raw (Math.max spread) at 200,000 points; and the basis blamed
// float addition when 2-decimal printing made a forecast equal the
// last value. Refuse only truly non-finite exact results.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure8-a" }, userId: "cure8-a" };

describe("AUDIT-22-PASS8 cure", () => {
  it("detect clustered huge-opposite: mean/stdDev equal interleaved", async () => {
    const interleaved = await call("detectAnomalies", A,
      { dataPoints: [1e308, -1e308, 1e308, -1e308, 1] });
    assert.equal(interleaved.ok, true, JSON.stringify(interleaved));
    const clustered = await call("detectAnomalies", A,
      { dataPoints: [1e308, 1e308, -1e308, -1e308, 1] });
    assert.equal(clustered.ok, true, JSON.stringify(clustered));
    assert.equal(clustered.result.mean, 0.2);
    assert.equal(clustered.result.mean, interleaved.result.mean);
    assert.equal(clustered.result.stdDev, interleaved.result.stdDev);
    assert.equal(clustered.result.stdDev, 8.944271909999158e307);
  });

  it("detect constant 1e308 prints exact mean and stdDev 0", async () => {
    const det = await call("detectAnomalies", A,
      { dataPoints: [1e308, 1e308, 1e308, 1e308, 1e308] });
    assert.equal(det.ok, true, JSON.stringify(det));
    assert.equal(det.result.mean, 1e308);
    assert.equal(det.result.stdDev, 0);
    assert.equal(det.result.anomaliesFound, 0);
  });

  it("trend clustered huge-opposite computes; true overflow refuses", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [1e308, 1e308, -1e308, -1e308, 1, 2, 3] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.equal(tr.result.slope, -1.4285714285714286e307);
    assert.ok(tr.result.forecast.every((f) => Number.isFinite(f.predicted)),
      JSON.stringify(tr.result.forecast));
    assert.equal(tr.result.forecast[0].predicted, -5.714285714285714e307);
    // Forecast itself truly overflows: still an honest refusal.
    const over = await call("trendForecast", A,
      { dataPoints: [1e308, 1.5e308, 1.7e308] });
    assert.equal(over.ok, false, JSON.stringify(over));
    assert.equal(over.error, "overflow");
  });

  it("trend 200,000 points computes, dated and undated", async () => {
    const values = Array.from({ length: 200000 }, (_, i) => i);
    const tr = await call("trendForecast", A, { dataPoints: values });
    assert.equal(tr.ok, true, JSON.stringify(tr).slice(0, 200));
    assert.equal(tr.result.slope, 1);
    assert.equal(tr.result.forecast[0].predicted, 200000);
    const dated = values.map((v, i) => ({
      date: new Date(Date.UTC(2020, 0, 1) + i * 86400000)
        .toISOString().slice(0, 10),
      value: v,
    }));
    const trd = await call("trendForecast", A, { dataPoints: dated });
    assert.equal(trd.ok, true, JSON.stringify(trd).slice(0, 200));
    assert.equal(trd.result.slope, 1);
    assert.doesNotMatch(trd.result.basis, /irregularly/);
  });

  it("basis attributes forecast-equals-last truthfully", async () => {
    const tr = await call("trendForecast", A,
      { dataPoints: [100, 100.004, 100.008, 100.012, 100.016, 100.02] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.equal(tr.result.forecast[0].predicted, 100.02);
    assert.equal(tr.result.lastValue, 100.02);
    assert.doesNotMatch(tr.result.basis, /float addition/);
    assert.match(tr.result.basis, /printed precision \/ float scale/);
    // r² prints 1 for this not-exactly-perfect fit: disclosed.
    assert.equal(tr.result.rSquared, 1);
    assert.match(tr.result.basis, /r² prints as 1 after rounding/);
  });
});
