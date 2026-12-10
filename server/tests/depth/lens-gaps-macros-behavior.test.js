// tests/depth/lens-gaps-macros-behavior.test.js — behavioural + adversarial tests for
// the two macros added to close walk gaps:
//   calendar.events-search        (FIX-calendar-009: find an event outside the visible range)
//   metalearning.update_strategy  (FIX-metalearning: edit a strategy you defined)
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx, macroRuntime } from "./_harness.js";

describe("calendar.events-search", () => {
  let me, other;
  before(async () => {
    me = await depthCtx("gaps-cal-me");
    other = await depthCtx("gaps-cal-other");
    const mk = (ctx, title, start, extra = {}) => lensRun("calendar", "events-create", { params: { title, start, end: new Date(new Date(start).getTime() + 3600_000).toISOString(), ...extra } }, ctx);
    for (const r of [
      await mk(me, "Dentist", "2099-03-04T09:00:00Z", { location: "Main St clinic" }),
      await mk(me, "Board review", "2099-01-02T15:00:00Z", { description: "bring the dentist invoice" }),
      await mk(me, "Old dentist visit", "2001-05-06T09:00:00Z"),
      await mk(me, "Gym", "2099-02-01T07:00:00Z"),
      await mk(other, "Dentist (someone else)", "2099-01-01T09:00:00Z"),
    ]) assert.equal(r.ok, true, JSON.stringify(r));
  });

  it("matches title, description and location; upcoming first (soonest), then past (latest)", async () => {
    const r = await lensRun("calendar", "events-search", { params: { query: "DENTIST" } }, me);
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.events.map((e) => e.title), ["Board review", "Dentist", "Old dentist visit"]);
    assert.equal(r.result.total, 3);
    const loc = await lensRun("calendar", "events-search", { params: { query: "main st" } }, me);
    assert.deepEqual(loc.result.events.map((e) => e.title), ["Dentist"]);
    assert.equal(loc.result.events[0].location, "Main St clinic");
  });

  it("never returns another person's events", async () => {
    const r = await lensRun("calendar", "events-search", { params: { query: "someone else" } }, me);
    assert.equal(r.ok, true);
    assert.equal(r.result.total, 0);
  });

  it("honours limit but still reports the full total", async () => {
    const r = await lensRun("calendar", "events-search", { params: { query: "dentist", limit: 1 } }, me);
    assert.equal(r.result.events.length, 1);
    assert.equal(r.result.total, 3);
  });

  it("refuses an empty or oversized query", async () => {
    const blank = await lensRun("calendar", "events-search", { params: { query: "   " } }, me);
    const long = await lensRun("calendar", "events-search", { params: { query: "x".repeat(201) } }, me);
    assert.equal(blank.ok, false);
    assert.match(JSON.stringify(blank), /query required/);
    assert.equal(long.ok, false);
    assert.match(JSON.stringify(long), /query must be 200 characters or fewer/);
  });
});

describe("metalearning.update_strategy", () => {
  let runMacro, ownerCtx, otherCtx, id;
  before(async () => {
    ({ runMacro } = await macroRuntime("gaps-meta"));
    ownerCtx = await depthCtx("gaps-meta-owner");
    otherCtx = await depthCtx("gaps-meta-other");
    const d = await runMacro("metalearning", "define_strategy", { name: "Spaced recall", domain: "Languages" }, ownerCtx);
    id = d?.strategy?.id || d?.id;
    assert.ok(id, `define_strategy returned an id: ${JSON.stringify(d)}`);
  });

  it("the owner renames a strategy and changes its domain; the domain is normalised", async () => {
    const r = await runMacro("metalearning", "update_strategy", { strategyId: id, name: "  Spaced recall v2  ", domain: "Music" }, ownerCtx);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.strategy.name, "Spaced recall v2");
    assert.equal(r.strategy.domain, "music");
    assert.deepEqual(r.changed.sort(), ["domain", "name"]);
  });

  it("someone else can't edit it, and it is unchanged after the attempt", async () => {
    const r = await runMacro("metalearning", "update_strategy", { strategyId: id, name: "hijacked" }, otherCtx);
    assert.equal(r.ok, false);
    assert.match(r.error, /only edit strategies you defined/);
    const again = await runMacro("metalearning", "update_strategy", { strategyId: id, domain: "music" }, ownerCtx);
    assert.equal(again.strategy.name, "Spaced recall v2");
  });

  it("refuses empty, oversized and no-op edits, and unknown ids", async () => {
    for (const input of [{ name: "  " }, { domain: "" }, { name: "n".repeat(121) }, { domain: "d".repeat(61) }, {}]) {
      const r = await runMacro("metalearning", "update_strategy", { strategyId: id, ...input }, ownerCtx);
      assert.equal(r.ok, false, JSON.stringify(input));
    }
    const missing = await runMacro("metalearning", "update_strategy", { strategyId: "nope", name: "x" }, ownerCtx);
    assert.equal(missing.ok, false);
    assert.match(missing.error, /not found/i);
  });
});
