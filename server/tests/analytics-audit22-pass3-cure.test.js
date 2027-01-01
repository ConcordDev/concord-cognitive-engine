// AUDIT-22-PASS3 cure pins: export anonymizes every group label in
// the whole run incl. nested history diffs and post-run labels;
// infinite t/F is distinguished from undefined (0/0) with true
// summary reasons; bench calculators keep significant figures at
// tiny scale; describe/histogram printed figures stay true at
// big-base and subnormal scale; cohort/CSV minors labelled/strict.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure3-a" }, userId: "cure3-a" };
const seed = async (table, rows) => {
  for (let i = 0; i < rows.length; i++)
    {await call("event-track", A, { name: table, distinctId: `u${i}-${Math.random()}`, properties: rows[i] });}
};

describe("AUDIT-22-PASS3 cure", () => {
  it("export anonymizes post-run group labels inside nested history diffs", async () => {
    await seed("tt", [
      { g: "alice@example.com", v: 1 }, { g: "alice@example.com", v: 3 },
      { g: "bob@example.com", v: 10 }, { g: "bob@example.com", v: 14 },
    ]);
    const run = await call("greenbar-run", A, { table: "tt", procedure: "anova", valueKey: "v", groupKey: "g" });
    assert.equal(run.ok, true, JSON.stringify(run));
    await seed("tt", [{ g: "carol@example.com", v: 20 }, { g: "carol@example.com", v: 22 }]);
    const again = await call("greenbar-rerun", A, { runId: run.result.run.id });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.result.reproduced, false);
    const exp = await call("greenbar-export", A, {});
    assert.doesNotMatch(exp.result.content, /alice@example\.com|bob@example\.com|carol@example\.com/);
    const parsed = JSON.parse(exp.result.content);
    const diffText = JSON.stringify(parsed.runs[0].history[0].diff);
    assert.match(diffText, /Group 3/); // the new group, anonymized in the diff
    // owner's own sheet still shows the real labels
    const board = await call("greenbar-board", A, {});
    assert.match(JSON.stringify(board.result.runs), /carol@example\.com/);
    // claim scoped: user-chosen table/property names travel verbatim
    assert.match(parsed.provenance, /table names and property keys .* verbatim/i);
  });

  it("infinite t/F prints infinite with a true reason; 0/0 stays undefined", async () => {
    await seed("tt", [{ g: "A", v: 5 }, { g: "A", v: 5 }, { g: "B", v: 9 }, { g: "B", v: 9 }]);
    const tt = await call("greenbar-run", A, { table: "tt", procedure: "ttest", valueKey: "v", groupKey: "g" });
    assert.equal(tt.ok, true, JSON.stringify(tt));
    assert.equal(tt.result.run.result.t, "Infinity");
    assert.equal(tt.result.run.result.p, 0);
    assert.match(tt.result.run.summary, /infinite/i);
    assert.doesNotMatch(tt.result.run.summary, /undefined|constant and equal/);
    await seed("an", [{ g: "A", v: 5 }, { g: "A", v: 5 }, { g: "B", v: 9 }, { g: "B", v: 9 }]);
    const an = await call("greenbar-run", A, { table: "an", procedure: "anova", valueKey: "v", groupKey: "g" });
    assert.equal(an.result.run.result.f, "Infinity");
    assert.equal(an.result.run.result.p, 0);
    assert.equal(an.result.run.result.etaSquared, 1);
    assert.match(an.result.run.summary, /infinite/i);
    assert.doesNotMatch(an.result.run.summary, /undefined \(no variance\)/);
    await seed("reg", [{ x: 1, y: 3 }, { x: 2, y: 5 }, { x: 3, y: 7 }, { x: 4, y: 9 }]);
    const reg = await call("greenbar-run", A, { table: "reg", procedure: "regression", xKey: "x", yKey: "y" });
    assert.equal(reg.result.run.result.t, "Infinity");
    assert.equal(reg.result.run.result.p, 0);
    assert.match(reg.result.run.summary, /infinite/i);
    // truly undefined (0/0) stays null with the true reason
    await seed("eq", [{ g: "A", v: 5 }, { g: "A", v: 5 }, { g: "B", v: 5 }, { g: "B", v: 5 }]);
    const eq = await call("greenbar-run", A, { table: "eq", procedure: "ttest", valueKey: "v", groupKey: "g" });
    assert.equal(eq.result.run.result.t, null);
    assert.equal(eq.result.run.result.p, null);
    assert.match(eq.result.run.summary, /undefined \(both groups constant and equal\)/);
    // export rebuild keeps the infinite truth, labels anonymized
    const exp = await call("greenbar-export", A, {});
    const ttExp = JSON.parse(exp.result.content).runs.find((r) => r.table === "tt");
    assert.equal(ttExp.result.t, "Infinity");
    assert.match(ttExp.summary, /infinite/i);
    assert.doesNotMatch(ttExp.summary, /undefined/);
  });

  it("bench calculators keep significant figures at tiny scale", async () => {
    const det = await call("detectAnomalies", A, { dataPoints: [1e-9, 2e-9, 1e-9, 2e-9, 1e-9] });
    assert.equal(det.ok, true, JSON.stringify(det));
    assert.ok(det.result.mean > 0 && det.result.mean < 2e-9, `mean ${det.result.mean}`);
    assert.ok(det.result.stdDev > 0, `stdDev ${det.result.stdDev}`);
    const tr = await call("trendForecast", A, { dataPoints: [1e-9, 2e-9, 3e-9, 4e-9] });
    assert.equal(tr.ok, true, JSON.stringify(tr));
    assert.equal(tr.result.slope, 1e-9);
    assert.equal(tr.result.trend, "upward");
    assert.ok(tr.result.forecast.every((f) => f.predicted > 4e-9), JSON.stringify(tr.result.forecast));
    assert.equal(tr.result.rSquared, 1);
  });

  it("describe printed figures are true at big-base and subnormal scale", async () => {
    await seed("bigbase", [1e15, 1e15 + 2, 1e15 + 4, 1e15 + 6].map((v) => ({ v })));
    const big = await call("greenbar-run", A, { table: "bigbase", procedure: "describe", valueKey: "v" });
    const br = big.result.run.result;
    assert.equal(br.min, 1e15); assert.equal(br.max, 1e15 + 6);
    assert.ok(br.min < br.mean && br.mean < br.max, JSON.stringify(br));
    assert.ok(br.sd > 0);
    assert.equal(br.histogram.reduce((s, b) => s + b.count, 0), 4);
    for (const b of br.histogram) assert.ok(b.from < b.to, `bin ${b.from}–${b.to}`);
    await seed("sub", [5e-324, 1e-323, 1.5e-323].map((v) => ({ v })));
    const sub = await call("greenbar-run", A, { table: "sub", procedure: "describe", valueKey: "v" });
    const sr = sub.result.run.result;
    assert.ok(sr.min < sr.max, JSON.stringify(sr));
    assert.equal(sr.histogram.reduce((s, b) => s + b.count, 0), 3);
    for (const b of sr.histogram) assert.ok(b.from <= b.to, `bin ${b.from}–${b.to}`);
    assert.match(sr.method, /collapsed|rounding/i); // degenerate edges suppressed, disclosed
  });

  it("cohort increase labelled, cohort name strict, blank-id and underflow CSV honest", async () => {
    const inc = await call("cohortAnalysis", A, { cohorts: [{ name: "x", initialUsers: 100, retention: [10, 90] }] });
    assert.equal(inc.ok, true);
    assert.match(JSON.stringify(inc.result), /increase.*inconsistent|inconsistent.*increase/i);
    assert.equal((await call("cohortAnalysis", A, { cohorts: [{ name: 123, initialUsers: 10, retention: [5] }] })).ok, false);
    const blank = await call("greenbar-import", A, { table: "c5", csv: "id,score\n,5\n,6" });
    assert.equal(blank.ok, true, JSON.stringify(blank));
    assert.match(blank.result.note, /blank id/i);
    assert.match(blank.result.note, /csv-import/);
    const under = await call("greenbar-import", A, { table: "c6", csv: "id,v\nu1,1e-999\nu2,5e-324\nu3,0" });
    assert.equal(under.ok, true, JSON.stringify(under));
    const evs = (await call("event-list", A, { name: "c6" })).result.events;
    assert.equal(evs.find((e) => e.distinctId === "u1").properties.v, "1e-999"); // text, not 0
    assert.equal(evs.find((e) => e.distinctId === "u2").properties.v, 5e-324);
    assert.equal(evs.find((e) => e.distinctId === "u3").properties.v, 0);
  });
});
