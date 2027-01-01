// Analytics Green-Bar hardening pins (lens 22/50): signed-out empty/
// refused, strict no-coercion (no fabricated metrics), atomic saves,
// counts-only board cohorts, honest undefined percentages.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`analytics.${name} not registered`);
  return await fn(ctx, { id: null, domain: "analytics", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerAnalyticsActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "hard-a" }, userId: "hard-a" };
const ANONS = [{ actor: {}, userId: null }, { actor: { userId: "anon" }, userId: "anon" },
  { actor: { userId: "guest" }, userId: "guest" }, { userId: "" }, {}];

async function seed(ctx = A) {
  const rows = [["A", 10], ["A", 12], ["B", 20], ["B", 22]];
  for (let i = 0; i < rows.length; i++) {
    await call("event-track", ctx, { name: "sale TEST", distinctId: `cust-${i}`,
      properties: { group: rows[i][0], value: rows[i][1] } });
  }
}

describe("analytics green-bar hardening", () => {
  it("signed-out actor reads/writes refused, board empty, platform refused", async () => {
    await seed();
    // legacy anon bucket content must never surface
    globalThis._concordSTATE.analyticsLens.events.set("anon",
      [{ id: "ev_x", name: "secret TEST", distinctId: "cust-secret", properties: {}, at: "2026-01-01T00:00:00.000Z" }]);
    for (const anon of ANONS) {
      for (const [name, input] of [
        ["event-list", {}], ["event-stream", {}], ["event-stats", {}],
        ["analytics-dashboard", {}], ["funnel-list", {}], ["cohort-list", {}],
        ["alert-list", {}], ["dashboard-list", {}], ["global-summary", {}],
        ["world-summary", { worldId: "w1" }], ["segment", { eventName: "sale TEST", propertyKey: "group" }],
        ["breakdown", { eventName: "sale TEST", dimensions: ["group"] }],
        ["retention-report", { cohortEvent: "sale TEST" }],
        ["path-analysis", {}], ["cohort-build", { includes: ["sale TEST"] }],
        ["range-compare", { current: { from: "2026-01-01", to: "2026-01-02" }, previous: { from: "2025-12-01", to: "2025-12-02" } }],
        ["greenbar-delete-run", { runId: "run_x" }], ["event-delete", { id: "ev_x" }],
        ["funnel-delete", { id: "x" }], ["dashboard-delete", { id: "x" }],
        ["alert-delete", { id: "x" }], ["cohort-delete", { id: "x" }],
      ]) {
        const r = await call(name, anon, input);
        assert.equal(r.ok, false, `${name} anon must refuse, got ${JSON.stringify(r).slice(0, 160)}`);
        assert.doesNotMatch(JSON.stringify(r), /cust-secret|secret TEST/);
      }
      const board = (await call("greenbar-board", anon, {})).result;
      assert.equal(board.viewer.signedIn, false);
      assert.equal(board.counts.totalEvents, 0);
    }
  });

  it("bench calculators refuse coerced/fabricated counts, store nothing", async () => {
    for (const stages of [
      [{ name: "a", count: "100" }, { name: "b", count: 50 }],
      [{ name: "a", count: -5 }, { name: "b", count: 50 }],
      [{ name: "a", count: 10.5 }, { name: "b", count: 5 }],
      [{ name: "a", count: true }, { name: "b", count: 5 }],
      [{ name: "a" }, { name: "b", count: 5 }],
    ]) {
      const r = await call("funnelAnalysis", A, { stages });
      assert.equal(r.ok, false, JSON.stringify(stages));
    }
    const okF = await call("funnelAnalysis", A, { stages: [{ name: "a", count: 100 }, { name: "b", count: 25 }] });
    assert.equal(okF.ok, true); assert.equal(okF.result.overallConversion, 25);
    for (const cohorts of [
      [{ name: "c", initialUsers: 10, retention: [11] }],
      [{ name: "c", initialUsers: "10", retention: [5] }],
      [{ name: "c", initialUsers: 10, retention: [-1] }],
    ]) assert.equal((await call("cohortAnalysis", A, { cohorts })).ok, false);
    for (const dataPoints of [
      [{ value: 1 }, { value: 2 }, { value: 3 }, { value: 4 }, { value: "oops" }],
      [{ value: 1 }, { value: 2 }, { value: 3 }, { value: 4 }, { value: null }],
      [1, 2, 3, 4, "5"],
    ]) assert.equal((await call("detectAnomalies", A, { dataPoints })).ok, false, JSON.stringify(dataPoints));
    const badTrend = await call("trendForecast", A, { dataPoints: [{ value: "12abc" }, { value: 2 }, { value: 3 }] });
    assert.equal(badTrend.ok, false);
  });

  it("event-track strict types, no [object Object], invalid date refused", async () => {
    for (const input of [
      { name: 42 }, { name: "x TEST", properties: { v: { nested: 1 } } },
      { name: "x TEST", properties: { v: true } },
      { name: "x TEST", properties: { v: Infinity } },
      { name: "x TEST", at: "not-a-date" },
      { name: "x TEST", distinctId: 7 },
      { name: "x TEST", properties: [1, 2] },
    ]) assert.equal((await call("event-track", A, input)).ok, false, JSON.stringify(input));
    const list = await call("event-list", A, {});
    assert.equal(list.result.total, 0, "refused tracks store nothing");
  });

  it("alert/dashboard strict, atomic: refused save preserves prior", async () => {
    const saved = await call("alert-save", A, { name: "bar TEST", kind: "threshold", op: "gt", metric: "count", threshold: 5, window: 7 });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    for (const input of [
      { name: "x", kind: "threshold", threshold: "5" },
      { name: "x", kind: "threshold", threshold: NaN },
      { name: "x", kind: "bogus", threshold: 1 },
      { name: "x", kind: "threshold", op: "gte", threshold: 1 },
      { name: "x", kind: "threshold", metric: "sum", threshold: 1 },
      { name: "x", kind: "threshold", threshold: 1, window: "7" },
      { name: "x", kind: "threshold", threshold: 1, window: 0 },
      { id: saved.result.alert.id, name: "renamed", kind: "threshold", threshold: "9" },
    ]) assert.equal((await call("alert-save", A, input)).ok, false, JSON.stringify(input));
    const alerts = (await call("alert-list", A, {})).result.alerts;
    assert.equal(alerts.length, 1); assert.equal(alerts[0].name, "bar TEST"); assert.equal(alerts[0].threshold, 5);

    const dash = await call("dashboard-save", A, { name: "dash TEST",
      widgets: [{ kind: "metric", title: "m", config: { eventName: "sale TEST" } }] });
    assert.equal(dash.ok, true, JSON.stringify(dash));
    for (const widgets of [
      [{ kind: "bogus", title: "m", config: {} }],
      [{ kind: "metric", title: "m", config: { distinctId: "cust-1" } }],
      [{ kind: "metric", title: "m", config: { eventName: 5 } }],
      [{ kind: "metric", title: "m", x: "2" }],
      "not-array",
    ]) {
      const r = await call("dashboard-save", A, { id: dash.result.dashboard.id, name: "renamed", widgets });
      assert.equal(r.ok, false, JSON.stringify(widgets));
    }
    const got = await call("dashboard-get", A, { id: dash.result.dashboard.id });
    assert.equal(got.result.dashboard.name, "dash TEST", "refused update is atomic");
  });

  it("greenbar run strict seed/groups/keys; refused runs store nothing", async () => {
    await seed();
    for (const input of [
      { table: "sale TEST", procedure: "describe", valueKey: "value", seed: "42" },
      { table: "sale TEST", procedure: "describe", valueKey: "value", seed: 42.5 },
      { table: "sale TEST", procedure: "describe", valueKey: "value", seed: true },
      { table: "sale TEST", procedure: "ttest", valueKey: "value", groupKey: "group", groupA: "A", groupB: "A", seed: 1 },
      { table: "sale TEST", procedure: "ttest", valueKey: "group", groupKey: "group", seed: 1 },
      { table: "sale TEST", procedure: "regression", xKey: "value", yKey: "value", seed: 1 },
      { table: "sale TEST", procedure: "describe", valueKey: 5, seed: 1 },
    ]) assert.equal((await call("greenbar-run", A, input)).ok, false, JSON.stringify(input));
    const board = (await call("greenbar-board", A, {})).result;
    assert.equal(board.counts.runs, 0);
  });

  it("import strict: duplicate headers, ragged rows, silent truncation refused atomically", async () => {
    for (const csv of [
      "group,group,value\nA,A,10\n",
      "group,value\nA,10,extra\n",
      "group,value\nA\n",
      "group,,value\nA,x,10\n",
    ]) {
      const r = await call("greenbar-import", A, { table: "imp TEST", csv });
      assert.equal(r.ok, false, csv);
    }
    const many = "v\n" + Array.from({ length: 1001 }, (_, i) => String(i)).join("\n") + "\n";
    assert.equal((await call("greenbar-import", A, { table: "imp TEST", csv: many })).ok, false,
      "over-cap import refused, not silently truncated");
    assert.equal((await call("greenbar-import", A, { table: "imp TEST", csv: 42 })).ok, false);
    const board = (await call("greenbar-board", A, {})).result;
    assert.equal(board.counts.totalEvents, 0, "refused imports add nothing");
  });

  it("honest undefined percentages + counts-only board cohorts + metric strict", async () => {
    await seed();
    const r = await call("range-compare", A, { eventName: "sale TEST",
      current: { from: "2000-01-01", to: "2999-01-01" }, previous: { from: "1990-01-01", to: "1990-01-02" } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.pctChange, null, "pct change from zero is undefined, not 100");
    assert.equal((await call("range-compare", A, { metric: "sum",
      current: { from: "2026-01-01", to: "2026-01-02" }, previous: { from: "2025-01-01", to: "2025-01-02" } })).ok, false);
    assert.equal((await call("breakdown", A, { eventName: "sale TEST", dimensions: ["group"], metric: "sum" })).ok, false);
    await call("cohort-save", A, { name: "buyers TEST", includes: ["sale TEST"], excludes: [] });
    const board = (await call("greenbar-board", A, {})).result;
    assert.equal(board.cohorts[0].result.size, 4);
    assert.equal(board.cohorts[0].result.members, undefined, "board cohorts are counts only");
    assert.doesNotMatch(JSON.stringify(board.cohorts), /cust-/);
    const ex = await call("greenbar-export", A, {});
    assert.doesNotMatch(ex.result.content, /cust-/, "export never carries distinct ids");
  });

  it("overflow results refused, never null-mean sheets", async () => {
    // AUDIT-22-PASS2 contract: a finite huge mean prints exact (no
    // rounding overflow); refusal is only for truly non-finite stats.
    await call("event-track", A, { name: "huge TEST", distinctId: "u1", properties: { v: 1e308 } });
    await call("event-track", A, { name: "huge TEST", distinctId: "u2", properties: { v: 1e308 } });
    const ok = await call("greenbar-run", A, { table: "huge TEST", procedure: "describe", valueKey: "v", seed: 1 });
    assert.equal(ok.ok, true, JSON.stringify(ok).slice(0, 200));
    assert.equal(ok.result.run.result.mean, 1e308);
    await call("event-track", A, { name: "spread TEST", distinctId: "u1", properties: { v: 1.7e308 } });
    await call("event-track", A, { name: "spread TEST", distinctId: "u2", properties: { v: -1.7e308 } });
    const r = await call("greenbar-run", A, { table: "spread TEST", procedure: "describe", valueKey: "v", seed: 1 });
    assert.equal(r.ok, false, JSON.stringify(r).slice(0, 200)); // SD itself overflows
    const board = (await call("greenbar-board", A, {})).result;
    assert.equal(board.counts.runs, 1); // only the finite sheet printed
  });
});
