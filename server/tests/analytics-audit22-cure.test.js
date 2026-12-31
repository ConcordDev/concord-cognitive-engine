// AUDIT-22 cure pins: overflow refuses (never zero-fill), invalid
// filters refuse (never wrong-scope), export carries no raw property
// values, CSV honours timestamps without coercion, zero-base rates
// are undefined (null), seed/describe minors.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnalyticsActions from "../domains/analytics.js";

const ACTIONS = new Map();
before(() => registerAnalyticsActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = {}; });
const call = async (n, ctx, input = {}) =>
  ACTIONS.get(n)(ctx, { id: null, data: input, meta: {} }, input);
const A = { actor: { userId: "cure-a" }, userId: "cure-a" };
async function seed() {
  for (let i = 0; i < 3; i++) {await call("event-track", A, { name: "buy", distinctId: `secret-${i}`,
    properties: { email: `person${i}@example.com`, amount: 10 + i, group: i < 2 ? "X" : "Y" },
    at: `2026-01-0${i + 1}T00:00:00Z` });}
}

describe("AUDIT-22 cure", () => {
  it("bench overflow refuses instead of printing zeros", async () => {
    // Contract update (AUDIT-22-PASS8): constant 1e308 detect has a
    // finite exact mean/stdDev and now prints them; refusal is only
    // for a truly non-finite exact result (trend forecast below).
    const constant = await call("detectAnomalies", A, { dataPoints: [1e308, 1e308, 1e308, 1e308, 1e308] });
    assert.equal(constant.ok, true); assert.equal(constant.result.mean, 1e308); assert.equal(constant.result.stdDev, 0);
    assert.equal((await call("trendForecast", A, { dataPoints: [1e308, 1.5e308, 1.7e308] })).ok, false);
    const big = await call("detectAnomalies", A, { dataPoints: [1e307, 1e307, 1e307, 1e307, 1e307] });
    assert.equal(big.ok, true); assert.equal(big.result.mean, 1e307); // finite huge not zeroed by rounding
    const noisy = await call("trendForecast", A, { dataPoints: Array.from({ length: 10 }, (_, i) => i % 2 ? 100 : 0) });
    assert.equal(noisy.result.confidence, "low"); // n>=10 alone is not moderate
  });

  it("invalid filters refuse across breakdown/path/cohort/dashboard/stream/range", async () => {
    await seed();
    for (const [name, input] of [
      ["breakdown", { eventName: "buy", dimensions: ["group"], from: "not-a-date" }],
      ["breakdown", { eventName: "buy", dimensions: ["group"], from: "2026-02-01", to: "2026-01-01" }],
      ["breakdown", { eventName: "buy", dimensions: [123] }],
      ["path-analysis", { filters: [{ key: "amount", op: "bogus", value: "999" }] }],
      ["path-analysis", { maxSteps: "abc" }],
      ["cohort-build", { includes: ["buy"], filters: [{ key: "amount", op: "gt", value: "abc" }] }],
      ["cohort-build", { includes: [123] }],
      ["event-stream", { since: "garbage" }],
      ["event-stream", { limit: "abc" }],
      ["event-stream", { limit: 0 }],
      ["range-compare", { current: { from: "2026-02-01", to: "2026-01-01" }, previous: { from: "2025-12-01", to: "2025-12-31" } }],
      ["dashboard-save", { name: "d", widgets: [{ kind: "metric", config: { eventName: "buy", from: "garbage" } }] }],
      ["dashboard-save", { name: "d", widgets: [{ kind: "metric", config: { filters: [{ key: "amount", op: "gt", value: "abc" }] } }] }],
      ["funnel-build", { steps: [123, "buy"] }],
      ["funnel-save", { name: "f", steps: [123, "buy"] }],
    ]) assert.equal((await call(name, A, input)).ok, false, `${name} ${JSON.stringify(input)}`);
    // valid gt still works, numeric-string threshold accepted strictly
    const c = await call("cohort-build", A, { includes: ["buy"], filters: [{ key: "amount", op: "gt", value: "10" }] });
    assert.equal(c.ok, true); assert.equal(c.result.size, 2);
    assert.equal(c.result.members, undefined); // counts only, no id list
    const dash = await call("dashboard-save", A, { name: "ok", widgets: [{ kind: "metric", config: { eventName: "buy", from: "2026-01-02" } }] });
    assert.equal(dash.ok, true);
    const got = await call("dashboard-get", A, { id: dash.result.dashboard.id });
    assert.equal(got.result.dashboard.widgets[0].data.value, 2);
  });

  it("export strips raw property values (email-like) and distinct ids", async () => {
    await seed();
    const exp = await call("greenbar-export", A, {});
    assert.equal(exp.ok, true);
    assert.doesNotMatch(exp.result.content, /person0@example\.com|secret-/);
    assert.doesNotMatch(exp.result.content, /topValues/);
    const payload = JSON.parse(exp.result.content);
    assert.equal(payload.tables[0].properties.find((p) => p.key === "email").distinctValues, 3);
  });

  it("CSV honours timestamp, no leading-zero/hex coercion, normalized dedupe, column cap", async () => {
    const csv = "id,code,when,score\nu1,00123,2020-01-01,0x10\nu2,00456,2020-01-02,1e3";
    const r = await call("greenbar-import", A, { table: "t3", csv });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(r.result.note, /when/);
    const evs = (await call("event-list", A, { name: "t3" })).result.events;
    assert.equal(evs.find((e) => e.distinctId === "u1").at.slice(0, 10), "2020-01-01");
    assert.equal(evs.find((e) => e.distinctId === "u1").properties.code, "00123");
    assert.equal(evs.find((e) => e.distinctId === "u1").properties.score, "0x10");
    assert.equal(evs.find((e) => e.distinctId === "u2").properties.score, 1000);
    assert.equal(evs.find((e) => e.distinctId === "u1").properties.when, undefined);
    const again = await call("greenbar-import", A, { table: "t3", csv: csv + "\n\n" });
    assert.equal(again.result.added, 0); assert.equal(again.result.deduped, true);
    const wide = Array.from({ length: 60 }, (_, i) => "c" + i).join(",") + "\n" + Array.from({ length: 60 }, () => 1).join(",");
    assert.equal((await call("greenbar-import", A, { table: "wide", csv: wide })).ok, false);
    assert.equal((await call("greenbar-import", A, { table: "bad", csv: "id,when\nu1,not-a-date" })).ok, false);
    assert.equal((await call("greenbar-import", A, { table: "bad2", csv: 'a,b\n"unclosed,2' })).ok, false);
    const noTs = await call("greenbar-import", A, { table: "plain", csv: "id,v\nu1,5" });
    assert.match(noTs.result.note, /import time/i);
  });

  it("funnel/cohort zero-base rates are undefined, not fabricated", async () => {
    const f = await call("funnelAnalysis", A, { stages: [{ name: "a", count: 0 }, { name: "b", count: 5 }, { name: "c", count: 10 }] });
    assert.equal(f.result.stages[1].dropoff, null);
    assert.equal(f.result.stages[1].conversionFromTop, null);
    assert.equal(f.result.overallConversion, null);
    assert.equal(f.result.worstDropoffRate, -100); // 5->10 growth is real
    const co = await call("cohortAnalysis", A, { cohorts: [{ name: "x", initialUsers: 0, retention: [0] }] });
    assert.equal(co.result.cohorts[0].retentionCurve[0].rate, null);
    assert.equal(co.result.cohorts[0].avgRetention, null);
    const fb = await call("funnel-build", A, { steps: ["nope", "buy"] });
    assert.equal(fb.result.steps[0].conversionFromPrev, null);
    assert.equal(fb.result.overallConversion, null);
  });

  it("describe n=1 sd/se null; seed must be effective uint32", async () => {
    await call("event-track", A, { name: "solo", distinctId: "u1", properties: { v: 5 } });
    const d = await call("greenbar-run", A, { table: "solo", procedure: "describe", valueKey: "v" });
    assert.equal(d.ok, true, JSON.stringify(d));
    assert.equal(d.result.run.result.sd, null); assert.equal(d.result.run.result.se, null);
    for (const seed of [0, -1, 4294967296]) {
      assert.equal((await call("greenbar-run", A, { table: "solo", procedure: "describe", valueKey: "v", seed })).ok, false, `seed ${seed}`);
    }
    assert.equal((await call("greenbar-run", A, { table: "solo", procedure: "describe", valueKey: "v", seed: 4294967295 })).ok, true);
  });
});
