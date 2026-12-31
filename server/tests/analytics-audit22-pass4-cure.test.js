// AUDIT-22-PASS4 cure pins: signed infinite t; bench safeRound 17
// significant figures at big base; describe histogram bin edges
// overflow-safe at huge spread with true collapse reason; subnormal
// trend r² computed and forecast not collapsed to last value.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure4-a" }, userId: "cure4-a" };
const seed = async (table, rows) => {
  for (let i = 0; i < rows.length; i++)
    {await call("event-track", A, { name: table, distinctId: `u${i}-${Math.random()}`, properties: rows[i] });}
};

describe("AUDIT-22-PASS4 cure", () => {
  it("infinite t keeps its sign in ttest, regression and export", async () => {
    await seed("ttneg", [{ g: "A", v: 9 }, { g: "A", v: 9 }, { g: "B", v: 5 }, { g: "B", v: 5 }]);
    const tt = await call("greenbar-run", A, { table: "ttneg", procedure: "ttest", valueKey: "v", groupKey: "g" });
    assert.equal(tt.ok, true, JSON.stringify(tt));
    assert.equal(tt.result.run.result.diff, -4);
    assert.equal(tt.result.run.result.t, "-Infinity");
    assert.equal(tt.result.run.result.p, 0);
    assert.match(tt.result.run.summary, /-∞ \(infinite/);
    const exp = await call("greenbar-export", A, {});
    const ttExp = JSON.parse(exp.result.content).runs.find((r) => r.table === "ttneg");
    assert.equal(ttExp.result.t, "-Infinity");
    assert.match(ttExp.summary, /-∞ \(infinite/);
    await seed("regneg", [{ x: 1, y: 9 }, { x: 2, y: 7 }, { x: 3, y: 5 }, { x: 4, y: 3 }]);
    const reg = await call("greenbar-run", A, { table: "regneg", procedure: "regression", xKey: "x", yKey: "y" });
    assert.equal(reg.result.run.result.slope, -2);
    assert.equal(reg.result.run.result.t, "-Infinity");
    assert.match(reg.result.run.summary, /slope t = -∞ \(infinite/);
    // positive shapes unchanged
    await seed("ttpos", [{ g: "A", v: 5 }, { g: "A", v: 5 }, { g: "B", v: 9 }, { g: "B", v: 9 }]);
    const pos = await call("greenbar-run", A, { table: "ttpos", procedure: "ttest", valueKey: "v", groupKey: "g" });
    assert.equal(pos.result.run.result.t, "Infinity");
  });

  it("bench safeRound keeps 17 figures at big base", async () => {
    const tr = await call("trendForecast", A, { dataPoints: [1e15, 1e15 + 2, 1e15 + 4, 1e15 + 6] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.equal(tr.result.slope, 2);
    assert.equal(tr.result.lastValue, 1e15 + 6);
    assert.deepEqual(tr.result.forecast.map((f) => f.predicted),
      [1e15 + 8, 1e15 + 10, 1e15 + 12, 1e15 + 16, 1e15 + 20]);
    const det = await call("detectAnomalies", A, { dataPoints: [1e15, 1e15 + 2, 1e15 + 4, 1e15 + 6, 1e15 + 100] });
    assert.equal(det.ok, true, JSON.stringify(det));
    assert.equal(det.result.mean, 1000000000000022.4);
    assert.ok(det.result.stdDev > 38 && det.result.stdDev < 39, `stdDev ${det.result.stdDev}`);
  });

  it("describe bins are overflow-safe at huge spread, true reason only", async () => {
    await seed("huge", [{ v: 1e308 }, { v: 1.5e308 }]);
    const r = await call("greenbar-run", A, { table: "huge", procedure: "describe", valueKey: "v" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const res = r.result.run.result;
    assert.equal(res.histogram.length, 10, JSON.stringify(res.histogram));
    assert.equal(res.histogram.reduce((s, b) => s + b.count, 0), 2);
    for (let i = 0; i < 10; i++) {
      assert.ok(Number.isFinite(res.histogram[i].from) && Number.isFinite(res.histogram[i].to));
      assert.ok(res.histogram[i].from < res.histogram[i].to, `bin ${i}`);
      if (i > 0) assert.equal(res.histogram[i - 1].to, res.histogram[i].from);
    }
    assert.equal(res.histogram[0].from, 1e308);
    assert.equal(res.histogram[9].to, 1.5e308);
    assert.doesNotMatch(res.method, /too narrow|collapsed/);
    // opposite-sign huge spread also prints ordered true bins
    await seed("huge2", [{ v: -1e308 }, { v: 1e308 }]);
    const r2 = await call("greenbar-run", A, { table: "huge2", procedure: "describe", valueKey: "v" });
    const res2 = r2.result.run.result;
    assert.equal(res2.histogram.length, 10, JSON.stringify(res2.histogram));
    assert.equal(res2.histogram.reduce((s, b) => s + b.count, 0), 2);
    for (const b of res2.histogram) assert.ok(b.from < b.to);
  });

  it("subnormal trend computes r² and forecast above last value", async () => {
    const tr = await call("trendForecast", A, { dataPoints: [5e-324, 1e-323, 1.5e-323, 2e-323] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.equal(tr.result.trend, "upward");
    assert.ok(tr.result.slope > 0, `slope ${tr.result.slope}`);
    assert.equal(tr.result.rSquared, 1);
    assert.ok(tr.result.forecast[0].predicted > tr.result.lastValue,
      `forecast ${tr.result.forecast[0].predicted} last ${tr.result.lastValue}`);
    // constant series: r² truly undefined stays null, disclosed in basis
    const flat = await call("trendForecast", A, { dataPoints: [5, 5, 5, 5] });
    assert.equal(flat.result.rSquared, null);
    assert.match(flat.result.basis, /r² undefined|no variance/i);
  });
});
