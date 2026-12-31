// Defense — Military Operations & Readiness hardening pins (lens 30).
// Placeholder identities, strict no-coercion inputs, atomic
// validate-before-mutate updates, lifecycles, calculator defaults,
// import re-validation, legacy projection, Calendar claim race.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerDefenseActions from "../domains/defense.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  return ACTIONS.get(`defense.${name}`)(ctx, { id: null, data: params, meta: {} }, params);
}
before(() => { registerDefenseActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  delete globalThis.__concordLensActions;
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

describe("defense battalion board hardening", () => {
  it("placeholder identities never read or write a bucket", () => {
    for (const id of ["anon", " ANON ", "guest", "anonymous", 0, false, {}, []]) {
      globalThis._concordSTATE = {};
      const ctx = { actor: { userId: id }, userId: id };
      assert.equal(call("unit-upsert", ctx, { name: "TEST X" }).ok, false, JSON.stringify(id));
      assert.equal(call("threat-escalate", ctx, { id: "x" }).ok, false);
      assert.equal(call("readiness-board", ctx).result.counts.units, 0);
      assert.equal(call("readiness-export", ctx).ok, false);
    }
  });

  it("strict inputs refuse coercion, truncation, and silent defaults", () => {
    assert.equal(call("unit-upsert", ctxA, { name: { x: 1 } }).ok, false);
    assert.equal(call("unit-upsert", ctxA, { name: "x".repeat(81) }).ok, false);
    assert.equal(call("unit-upsert", ctxA, { name: "TEST U", kind: "battalion" }).ok, false);
    assert.equal(call("asset-upsert", ctxA, { designation: "TEST A", status: "" }).ok, false);
    assert.equal(call("unit-upsert", ctxA, { name: "TEST U", authorized: "4" }).ok, false);
    assert.equal(call("unit-upsert", ctxA, { name: "TEST U", authorized: -1 }).ok, false);
    assert.equal(call("asset-upsert", ctxA, { designation: "TEST A", readiness: 101 }).ok, false);
    assert.equal(call("supply-request", ctxA, { item: "TEST", quantity: true }).ok, false);
    assert.equal(call("supply-request", ctxA, { item: "TEST", quantity: 1.5 }).ok, false);
    assert.equal(call("asset-upsert", ctxA, { designation: "TEST A", lat: 41 }).ok, false);
    assert.equal(call("training-upsert", ctxA, { title: "TEST T", date: "2026-02-30" }).ok, false);
    assert.equal(call("unit-upsert", ctxA, null).ok, false);
    assert.equal(call("unit-upsert", ctxA, []).ok, false);
    assert.equal(call("unit-upsert", ctxA, { id: "unit_nope", name: "TEST U" }).ok, false);
    assert.equal(call("comms-post", ctxA, { channel: "TEST", body: "x", classification: "secret" }).ok, false);
    assert.equal(call("readiness-board", ctxA).result.counts.units, 0);
  });

  it("updates are atomic and lifecycles are final where stated", () => {
    const marker = call("cop-add", ctxA, { kind: "operation", label: "TEST M", lat: 41, lon: -73 }).result.marker;
    assert.equal(call("cop-update", ctxA, { id: marker.id, label: "TEST Changed", lat: 999 }).ok, false);
    assert.equal(call("readiness-board", ctxA).result.markers[0].label, "TEST M");
    const supply = call("supply-request", ctxA, { item: "TEST Water", quantity: 2 }).result.request;
    assert.equal(call("supply-update", ctxA, { id: supply.id, item: "TEST Changed", quantity: 0 }).ok, false);
    assert.equal(call("supply-advance", ctxA, { id: supply.id, status: "delivered" }).ok, false);
    call("supply-advance", ctxA, { id: supply.id });
    call("supply-advance", ctxA, { id: supply.id });
    call("supply-advance", ctxA, { id: supply.id });
    assert.equal(call("supply-advance", ctxA, { id: supply.id, status: "cancelled" }).ok, false);
    const threat = call("threat-add", ctxA, { name: "TEST W", severity: "critical" }).result.threat;
    const esc = call("threat-escalate", ctxA, { id: threat.id, direction: "up" });
    assert.equal(esc.result.changed, false);
    assert.equal(esc.result.threat.history.length, 1);
    const comms = call("comms-post", ctxA, { channel: "TEST", body: "x" }).result.message;
    call("comms-ack", ctxA, { id: comms.id });
    const ackAt = call("readiness-board", ctxA).result.comms[0].acknowledgedAt;
    assert.equal(call("comms-ack", ctxA, { id: comms.id }).result.message.acknowledgedAt, ackAt);
  });

  it("calculators refuse invented defaults and never crash on garbage", () => {
    assert.equal(call("threatAssessment", ctxA, { threats: [{ name: "x" }] }).ok, false);
    assert.equal(call("readinessScore", ctxA, {}).ok, false);
    assert.equal(call("incidentResponse", ctxA, { type: "x", severity: 5 }).ok, false);
    assert.equal(call("resourceAllocation", ctxA, { resources: [{}], missions: [{ name: "m" }] }).ok, false);
    const okScore = call("readinessScore", ctxA, {
      personnelReady: 50, personnelTotal: 100, equipmentOperational: 50, equipmentTotal: 100,
      trainingCompletionPercent: 50, suppliesPercent: 50,
    });
    assert.equal(okScore.result.overallReadiness, 50);
  });

  it("import re-validates, strips claims, and reconciles", () => {
    const imp = call("readiness-import", ctxA, { export: {
      kind: "concord-defense-readiness-board",
      records: {
        units: [{ id: "u1", name: "TEST U", kind: "company", phase: "train", authorized: "lots", evil: 1 }],
        personnel: [{ id: "p1" }],
        training: [{ id: "t1", title: "TEST T", kind: "range", status: "scheduled", date: "2027-01-01", calendarEventId: "evt_forged" }],
      },
    } });
    assert.equal(imp.ok, true);
    assert.equal(imp.result.rejected.units, 1);
    assert.equal(imp.result.rejected.personnel, 1);
    assert.equal(imp.result.strippedCalendarClaims, 1);
    const board = call("readiness-board", ctxA).result;
    assert.equal(board.counts.units, 0);
    assert.equal(board.training[0].calendarEventId, null);
    assert.equal(call("readiness-import", ctxA, { export: { kind: "concord-defense-readiness-board", records: { units: "nope" } } }).ok, false);
  });

  it("legacy poison is excluded and counted, never crashes the board", () => {
    call("unit-upsert", ctxA, { name: "TEST Good" });
    const st = globalThis._concordSTATE.defenseLens;
    st.units.get("user_a").set("bad", { id: "bad" });
    st.personnel.set("user_a", new Map([["bad2", { id: "bad2", availability: "bogus" }]]));
    st.assets.set("user_a", new Map([["bad3", { id: "bad3", designation: "TEST A", status: "bogus", type: "bogus", readiness: "high", lat: "x", lon: null }]]));
    const board = call("readiness-board", ctxA).result;
    assert.equal(board.counts.units, 1);
    assert.equal(board.counts.personnel, 0);
    assert.ok(board.invalidRecords.total >= 3);
  });

  it("calendar claim is atomic under parallel sends and clears on edit", async () => {
    const training = call("training-upsert", ctxA, { title: "TEST Range", date: "2027-01-10", status: "scheduled" }).result.training;
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async (_c, _a, p) => {
      calls++; await new Promise((r) => setTimeout(r, 20));
      return { ok: true, result: { event: { id: "evt1", title: p.title } } };
    }]]);
    const [r1, r2] = await Promise.all([
      call("readiness-calendar-training", ctxA, { trainingId: training.id }),
      call("readiness-calendar-training", ctxA, { trainingId: training.id }),
    ]);
    assert.equal(calls, 1);
    assert.ok(r1.ok && r2.ok);
    call("training-upsert", ctxA, { id: training.id, title: "TEST Range", date: "2027-01-11", status: "scheduled" });
    assert.equal(call("readiness-board", ctxA).result.training[0].calendarEventId, null);
  });

  it("contracts validate inputs and sanitise poison rows", async () => {
    assert.equal((await call("usaspending-dod-contracts", ctxA, { keyword: "x", awardType: "bogus" })).ok, false);
    assert.equal((await call("usaspending-dod-contracts", ctxA, { keyword: "x", limit: "5" })).ok, false);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      results: [{ "Award ID": "A1", "Award Amount": "1000" }, { "Award ID": 123, "Award Amount": Infinity }, null],
      page_metadata: { total: "3" },
    }) });
    const r = await call("usaspending-dod-contracts", ctxA, { keyword: "TEST" });
    assert.equal(r.ok, true);
    assert.ok(r.result.results.every((row) => Number.isFinite(row.amount)));
    assert.ok(Number.isFinite(r.result.totalAmount));
    assert.equal(r.result.totalResults, null);
  });

  it("mission plan critical path is the chain; cycles refuse", () => {
    const a = call("mission-task-add", ctxA, { name: "TEST A", durationHours: 2 }).result.task;
    const b = call("mission-task-add", ctxA, { name: "TEST B", durationHours: 3, dependsOn: [a.id] }).result.task;
    call("mission-task-add", ctxA, { name: "TEST C", durationHours: 1 });
    assert.deepEqual(call("mission-plan", ctxA).result.criticalPath, [a.id, b.id]);
    assert.equal(call("mission-task-update", ctxA, { id: a.id, dependsOn: [b.id] }).ok, false);
    assert.equal(call("mission-task-add", ctxA, { name: "TEST D", dependsOn: ["nope"] }).ok, false);
  });
});
