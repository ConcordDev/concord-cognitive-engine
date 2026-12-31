// AUDIT-22-PASS2 cure pins: huge counts never truncated, nonexistent
// dates never roll over, timezone bounds are exact instants, export
// group labels never carry raw values, histogram reconciles to n,
// undefined statistics print null, CSV special headers case-insensitive.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure2-a" }, userId: "cure2-a" };

describe("AUDIT-22-PASS2 cure", () => {
  it("huge funnel/cohort counts refuse, safe counts print exact", async () => {
    assert.equal((await call("funnelAnalysis", A, { stages: [{ name: "a", count: 1e21 }, { name: "b", count: 5e20 }] })).ok, false);
    assert.equal((await call("cohortAnalysis", A, { cohorts: [{ name: "x", initialUsers: 1e21, retention: [5e20] }] })).ok, false);
    assert.equal((await call("funnelAnalysis", A, { stages: [{ name: "a", count: Number.MAX_SAFE_INTEGER + 1 }, { name: "b", count: 1 }] })).ok, false);
    const ok = await call("funnelAnalysis", A, { stages: [{ name: "a", count: Number.MAX_SAFE_INTEGER }, { name: "b", count: Number.MAX_SAFE_INTEGER }] });
    assert.equal(ok.ok, true); assert.equal(ok.result.stages[0].count, Number.MAX_SAFE_INTEGER);
    const inc = await call("funnelAnalysis", A, { stages: [{ name: "a", count: 10 }, { name: "b", count: 25 }] });
    assert.equal(inc.result.stages[1].increasesFromPrev, true);
    assert.match(inc.result.note, /increase.*inconsistent/i);
  });

  it("nonexistent dates refuse everywhere; timezone bounds are exact", async () => {
    for (let i = 0; i < 3; i++) {await call("event-track", A, { name: "buy", distinctId: `u${i}`,
      properties: { group: "X" }, at: ["2026-03-01T00:30:00Z", "2026-03-01T11:00:00Z", "2026-03-02T00:00:00Z"][i] });}
    for (const [name, input] of [
      ["breakdown", { eventName: "buy", dimensions: ["group"], from: "2026-02-30" }],
      ["breakdown", { eventName: "buy", dimensions: ["group"], to: "2026-04-31" }],
      ["event-stream", { since: "2026-02-30" }],
      ["range-compare", { current: { from: "2026-02-30", to: "2026-03-31" }, previous: { from: "2026-01-01", to: "2026-01-31" } }],
      ["dashboard-save", { name: "d", widgets: [{ kind: "metric", config: { eventName: "buy", from: "2026-02-30" } }] }],
      ["event-track", { name: "buy", distinctId: "ux", at: "2026-02-30T00:00:00Z" }],
      ["trendForecast", { dataPoints: [{ date: "2026-02-30", value: 1 }, { date: "2026-03-01", value: 2 }, { date: "2026-03-02", value: 3 }] }],
      ["greenbar-import", { table: "c1", csv: "id,when,score\nu1,2020-02-30,5" }],
    ]) assert.equal((await call(name, A, input)).ok, false, `${name} ${JSON.stringify(input)}`);
    assert.equal((await call("event-list", A, { name: "c1" })).result.total, 0); // atomic
    // 2026-03-02T00:00:00+14:00 is 2026-03-01T10:00:00Z exactly: the
    // 00:30Z event is before it and must not be included.
    const tz = await call("breakdown", A, { eventName: "buy", dimensions: ["group"], from: "2026-03-02T00:00:00+14:00" });
    assert.equal(tz.ok, true); assert.equal(tz.result.total, 2);
    // Date-only to is the whole UTC day; datetime to is that instant.
    assert.equal((await call("breakdown", A, { eventName: "buy", dimensions: ["group"], to: "2026-03-01" })).result.total, 2);
    assert.equal((await call("breakdown", A, { eventName: "buy", dimensions: ["group"], to: "2026-03-01T10:00:00Z" })).result.total, 1);
    const rc = await call("range-compare", A, { current: { from: "2026-03-01", to: "2026-03-01" }, previous: { from: "2026-02-01", to: "2026-02-28" } });
    assert.equal(rc.result.current.value, 2); assert.equal(rc.result.current.from, "2026-03-01");
  });

  it("export strips raw group labels from run, params, summary, history", async () => {
    for (const [g, v] of [["alice@example.com", 1], ["alice@example.com", 3], ["bob@example.com", 10], ["bob@example.com", 14]])
      {await call("event-track", A, { name: "tt", distinctId: g, properties: { g, v } });}
    const run = await call("greenbar-run", A, { table: "tt", procedure: "ttest", valueKey: "v", groupKey: "g" });
    assert.equal(run.ok, true, JSON.stringify(run));
    await call("greenbar-rerun", A, { runId: run.result.run.id });
    const exp = await call("greenbar-export", A, {});
    assert.doesNotMatch(exp.result.content, /alice@example\.com|bob@example\.com/);
    assert.match(exp.result.content, /Group 1/); assert.match(exp.result.content, /Group 2/);
    assert.match(JSON.parse(exp.result.content).provenance, /group labels are replaced/i);
    // owner's own sheet still shows the real labels
    const board = await call("greenbar-board", A, {});
    assert.match(JSON.stringify(board.result.runs), /alice@example\.com/);
  });

  it("histogram reconciles, tiny/huge describe not zeroed, undefined stats null", async () => {
    for (let i = 1; i <= 4; i++) await call("event-track", A, { name: "d", distinctId: `u${i}`, properties: { v: i, x: i, y: 7, g: i < 3 ? "X" : "Y" } });
    const desc = await call("greenbar-run", A, { table: "d", procedure: "describe", valueKey: "v" });
    const bins = desc.result.run.result.histogram;
    assert.equal(bins.reduce((s, b) => s + b.count, 0), 4);
    assert.equal(bins[bins.length - 1].count, 1);
    const reg = await call("greenbar-run", A, { table: "d", procedure: "regression", xKey: "x", yKey: "y" });
    assert.equal(reg.result.run.result.r, null); assert.equal(reg.result.run.result.rSquared, null);
    assert.match(reg.result.run.summary, /undefined/);
    const an = await call("greenbar-run", A, { table: "d", procedure: "anova", valueKey: "y", groupKey: "g" });
    assert.equal(an.result.run.result.etaSquared, null);
    assert.equal(an.result.run.result.f, null); assert.equal(an.result.run.result.p, null);
    for (let i = 0; i < 3; i++) await call("event-track", A, { name: "tiny", distinctId: `t${i}`, properties: { v: 1e-9 } });
    const tiny = await call("greenbar-run", A, { table: "tiny", procedure: "describe", valueKey: "v" });
    assert.equal(tiny.result.run.result.mean, 1e-9); assert.equal(tiny.result.run.result.min, 1e-9);
    assert.equal(tiny.result.run.result.max, 1e-9); assert.equal(tiny.result.run.result.sd, 0);
    for (let i = 0; i < 3; i++) await call("event-track", A, { name: "big", distinctId: `b${i}`, properties: { v: 1e303 } });
    const big = await call("greenbar-run", A, { table: "big", procedure: "describe", valueKey: "v" });
    assert.equal(big.ok, true, JSON.stringify(big)); assert.equal(big.result.run.result.mean, 1e303);
  });

  it("CSV id/timestamp headers are case-insensitive", async () => {
    const r = await call("greenbar-import", A, { table: "c2", csv: "ID,When,score\nu1,2020-01-01,5" });
    assert.equal(r.ok, true, JSON.stringify(r)); assert.match(r.result.note, /When/);
    const evs = (await call("event-list", A, { name: "c2" })).result.events;
    assert.equal(evs[0].distinctId, "u1"); assert.equal(evs[0].at.slice(0, 10), "2020-01-01");
    assert.equal(evs[0].properties.When, undefined); assert.equal(evs[0].properties.ID, undefined);
  });
});
