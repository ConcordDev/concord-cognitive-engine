// Analytics The Green-Bar honesty pins (approved look 2026-12-22 09:07 ET).
// Real statistics over the actor's own tracked-event tables; excluded
// rows counted, seed/hash recorded, REPRODUCED only on identical
// re-run, changed data prints diff, export aggregates only.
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
const A = { actor: { userId: "green-a", username: "Ana TEST" }, userId: "green-a" };
const B = { actor: { userId: "green-b", username: "Ben TEST" }, userId: "green-b" };
const ANON = { actor: {}, userId: null };

async function seedSales(ctx = A) {
  const rows = [
    ["A", 10], ["A", 12], ["A", 14], ["B", 20], ["B", 22], ["B", 24],
  ];
  for (let i = 0; i < rows.length; i++) {
    await call("event-track", ctx, { name: "sale TEST", distinctId: `cust-${i}`,
      properties: { group: rows[i][0], value: rows[i][1], spend: rows[i][1] * 2 + 1 } });
  }
}

describe("analytics green-bar honesty", () => {
  it("board tables reconcile, isolation, anon empty", async () => {
    await seedSales();
    const board = (await call("greenbar-board", A, {})).result;
    assert.equal(board.viewer.signedIn, true);
    assert.equal(board.counts.totalEvents, 6);
    assert.equal(board.tables.reduce((s, t) => s + t.rows, 0), 6);
    const table = board.tables.find((t) => t.name === "sale TEST");
    assert.equal(table.rows, 6);
    assert.equal(table.distinctUsers, 6);
    const valueProp = table.properties.find((p) => p.key === "value");
    assert.equal(valueProp.numericCount, 6);
    const groupProp = table.properties.find((p) => p.key === "group");
    assert.deepEqual(groupProp.topValues.map((v) => v.value).sort(), ["A", "B"]);
    const boardB = (await call("greenbar-board", B, {})).result;
    assert.equal(boardB.counts.totalEvents, 0, "other actor sees none of A's tables");
    assert.equal(boardB.tables.length, 0);
    const anon = (await call("greenbar-board", ANON, {})).result;
    assert.equal(anon.viewer.signedIn, false);
    assert.equal(anon.tables.length, 0);
  });

  it("Welch t-test known numbers, seeded bootstrap, identical re-run reproduces", async () => {
    await seedSales();
    const run = await call("greenbar-run", A, { table: "sale TEST", procedure: "ttest",
      valueKey: "value", groupKey: "group", groupA: "A", groupB: "B", seed: 42 });
    assert.equal(run.ok, true, JSON.stringify(run));
    const r = run.result.run;
    assert.equal(r.n, 6); assert.equal(r.excluded, 0); assert.equal(r.seed, 42);
    assert.match(r.inputHash, /^[a-f0-9]{64}$/);
    assert.equal(r.result.groups[0].mean, 12);
    assert.equal(r.result.groups[1].mean, 22);
    assert.equal(r.result.groups[0].sd, 2);
    assert.equal(r.result.diff, 10);
    assert.ok(Math.abs(r.result.t - 6.1237) < 0.001, `t=${r.result.t}`);
    assert.ok(Math.abs(r.result.df - 4) < 0.001);
    assert.ok(r.result.p > 0.002 && r.result.p < 0.006, `p=${r.result.p}`);
    assert.ok(r.result.bootstrapCi95[0] < 10 && r.result.bootstrapCi95[1] > 10);
    assert.match(r.result.assumptions, /not checked/i);
    const again = await call("greenbar-rerun", A, { runId: r.id });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.result.reproduced, true, "same table/procedure/seed -> same numbers");
    assert.equal(again.result.run.reproducedCount, 1);
    assert.deepEqual(again.result.diff, []);
  });

  it("excluded rows counted; ambiguous groups and tiny groups refused", async () => {
    await seedSales();
    await call("event-track", A, { name: "sale TEST", distinctId: "cust-x", properties: { group: "A" } });
    await call("event-track", A, { name: "sale TEST", distinctId: "cust-y", properties: { group: "C", value: "oops" } });
    const run = await call("greenbar-run", A, { table: "sale TEST", procedure: "describe", valueKey: "value", seed: 7 });
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.result.run.n, 6);
    assert.equal(run.result.run.excluded, 2, "missing + non-numeric counted, never zero-filled");
    assert.equal(run.result.run.result.mean, 17);
    const ambiguous = await call("greenbar-run", A, { table: "sale TEST", procedure: "ttest", valueKey: "value", groupKey: "group", seed: 7 });
    // C has no numeric rows, so only A/B are usable groups: this runs.
    assert.equal(ambiguous.ok, true, JSON.stringify(ambiguous));
    await call("event-track", A, { name: "sale TEST", distinctId: "cust-z", properties: { group: "C", value: 99 } });
    const three = await call("greenbar-run", A, { table: "sale TEST", procedure: "ttest", valueKey: "value", groupKey: "group", seed: 7 });
    assert.equal(three.ok, false);
    assert.match(three.message || three.error, /choose|groups/i);
    const tiny = await call("greenbar-run", A, { table: "sale TEST", procedure: "ttest",
      valueKey: "value", groupKey: "group", groupA: "A", groupB: "C", seed: 7 });
    assert.equal(tiny.ok, false);
    assert.match(tiny.message || tiny.error, /at least 2/i);
  });

  it("ANOVA and regression known numbers, finite JSON", async () => {
    const groups = [["A", 10], ["A", 12], ["B", 20], ["B", 22], ["C", 30], ["C", 32]];
    for (let i = 0; i < groups.length; i++) {
      await call("event-track", A, { name: "trial TEST", distinctId: `u${i}`,
        properties: { arm: groups[i][0], score: groups[i][1], x: i + 1, y: 2 * (i + 1) + 1 } });
    }
    const anova = await call("greenbar-run", A, { table: "trial TEST", procedure: "anova",
      valueKey: "score", groupKey: "arm", seed: 42 });
    assert.equal(anova.ok, true, JSON.stringify(anova));
    assert.equal(anova.result.run.result.grandMean, 21);
    assert.ok(anova.result.run.result.f > 50);
    assert.ok(anova.result.run.result.p < 0.01);
    assert.ok(anova.result.run.result.etaSquared > 0.9);
    const reg = await call("greenbar-run", A, { table: "trial TEST", procedure: "regression",
      xKey: "x", yKey: "y", seed: 42 });
    assert.equal(reg.ok, true, JSON.stringify(reg));
    assert.equal(reg.result.run.result.slope, 2);
    assert.equal(reg.result.run.result.intercept, 1);
    assert.equal(reg.result.run.result.r, 1);
    // PASS3 contract: perfect fit slope t is infinite, printed as the
    // JSON-safe string "Infinity" (never a bare Infinity/NaN token,
    // never null-as-undefined); p = 0.
    assert.equal(reg.result.run.result.t, "Infinity");
    assert.equal(reg.result.run.result.p, 0);
    assert.doesNotMatch(JSON.stringify(reg.result), /:Infinity|:NaN/);
  });

  it("changed data re-run prints diff and preserves original; export aggregates only; calendar dedupe", async () => {
    await seedSales();
    const run = (await call("greenbar-run", A, { table: "sale TEST", procedure: "ttest",
      valueKey: "value", groupKey: "group", groupA: "A", groupB: "B", seed: 42 })).result.run;
    await call("event-track", A, { name: "sale TEST", distinctId: "cust-new", properties: { group: "B", value: 40 } });
    const again = await call("greenbar-rerun", A, { runId: run.id });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.result.reproduced, false);
    assert.ok(again.result.diff.length > 0, "diff names what changed");
    assert.match(JSON.stringify(again.result.diff), /n|mean|diff/);
    assert.equal(again.result.run.result.diff, 10, "original result preserved");
    assert.equal(again.result.run.history.length, 1);
    const ex = await call("greenbar-export", A, { runId: run.id });
    assert.equal(ex.ok, true);
    const payload = JSON.parse(ex.result.content);
    assert.equal(payload.kind, "concord-greenbar-report");
    assert.doesNotMatch(ex.result.content, /cust-/, "raw row ids never exported");
    assert.match(payload.provenance, /aggregate/i);
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { created++; return { ok: true, result: { id: "ev1" } }; }]]);
    const c1 = await call("greenbar-calendar", A, { runId: run.id });
    assert.equal(c1.result.confirmed, true, JSON.stringify(c1)); assert.equal(created, 1);
    const c2 = await call("greenbar-calendar", A, { runId: run.id });
    assert.equal(c2.result.deduped, true); assert.equal(created, 1);
  });

  it("CSV import creates table rows once; same file deduped", async () => {
    const csv = "distinctId,group,value\nr1,A,10\nr2,A,12\nr3,B,20\nr4,B,22\n";
    const first = await call("greenbar-import", A, { table: "imported TEST", csv });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.result.added, 4);
    const second = await call("greenbar-import", A, { table: "imported TEST", csv });
    assert.equal(second.result.added, 0);
    assert.equal(second.result.deduped, true);
    const board = (await call("greenbar-board", A, {})).result;
    assert.equal(board.tables.find((t) => t.name === "imported TEST").rows, 4);
    const bad = await call("greenbar-import", A, { table: "x TEST", csv: "only-header\n" });
    assert.equal(bad.ok, false);
  });

  it("dashboard retention widget computes cohort retention, never unknown-kind", async () => {
    await seedSales();
    const saved = await call("dashboard-save", A, { name: "Retention TEST",
      widgets: [{ kind: "retention", title: "retention sale TEST", config: { eventName: "sale TEST" } }] });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const got = await call("dashboard-get", A, { id: saved.result.dashboard.id });
    assert.equal(got.ok, true, JSON.stringify(got));
    const data = got.result.dashboard.widgets[0].data;
    assert.equal(data.cohortSize, 6);
    assert.equal(data.retention[0].retained, 6);
    assert.equal(data.retention[0].pct, 100);
    assert.doesNotMatch(JSON.stringify(data), /unknown widget kind/);
  });
});
