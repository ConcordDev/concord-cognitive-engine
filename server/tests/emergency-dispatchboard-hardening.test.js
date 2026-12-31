// Dispatch Board hardening pins (lens 29 refinement): strict
// no-coercion validation, dispatch integrity (closed incidents,
// multi-unit clear, kind-mismatch named), calculator honesty (no
// invented defaults, one unit one incident), import projection with
// reciprocity + provenance strip, legacy-poison exclusion, Calendar
// claim-before-await, USGS field sanitisation.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEmergencyServicesActions from "../domains/emergencyservices.js";

const ACTIONS = new Map();
function register(domain, name, fn) { assert.equal(domain, "emergency-services"); ACTIONS.set(name, fn); }
function call(name, ctx, input = {}, art) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`emergency-services.${name} not registered`);
  return fn(ctx, art || { id: null, domain: "emergency-services", type: "domain_action", data: input, meta: {} }, input);
}
before(() => registerEmergencyServicesActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in test"); };
  delete globalThis.__concordLensActions;
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const art = (data) => ({ id: null, data, meta: {} });
const seedUnit = (over = {}) => call("unit-add", ctxA, { name: "TEST Amb", kind: "ambulance", ...over }).result.unit;
const seedIncident = (over = {}) => call("incident-create-geo", ctxA, { summary: "TEST incident", kind: "medical", priority: 2, ...over }).result.incident;

describe("dispatch board hardening — strict creation", () => {
  it("incident kind/priority/coords refuse present-but-invalid, nothing stored", () => {
    for (const bad of [
      { summary: "x", kind: "bogus", priority: 2 },
      { summary: "x", kind: "medical", priority: "2" },
      { summary: "x", kind: "medical", priority: true },
      { summary: "x", kind: "medical", priority: 2.5 },
      { summary: "x", kind: "medical", priority: 2, lat: 999, lng: 0 },
      { summary: "x", kind: "medical", priority: 2, lat: "41", lng: -73 },
      { summary: "x", kind: "medical", priority: 2, lat: 41 },
      { summary: 42, kind: "medical", priority: 2 },
      { summary: "x", kind: "medical", priority: 2, location: "y".repeat(201) },
    ]) assert.equal(call("incident-create-geo", ctxA, bad).ok, false, JSON.stringify(bad));
    assert.equal(call("dispatch-board", ctxA).result.counts.incidents, 0);
  });
  it("unit kind/status/name refuse; new unit cannot start dispatched", () => {
    for (const bad of [
      { name: "U", kind: "bogus" },
      { name: "U", kind: "patrol", status: "dispatched" },
      { name: "U", kind: "patrol", status: "bogus" },
      { name: "x".repeat(81), kind: "patrol" },
    ]) assert.equal(call("unit-add", ctxA, bad).ok, false, JSON.stringify(bad));
    assert.equal(call("dispatch-board", ctxA).result.counts.units, 0);
  });
  it("unit-update is atomic and coords range-checked", () => {
    const u = seedUnit();
    const r = call("unit-update", ctxA, { id: u.id, name: "Changed", kind: "bogus" });
    assert.equal(r.ok, false);
    assert.equal(call("dispatch-board", ctxA).result.units[0].name, "TEST Amb");
    assert.equal(call("unit-position", ctxA, { id: u.id, lat: 91, lng: 0 }).ok, false);
    assert.equal(call("dispatch-board", ctxA).result.units[0].hasPosition, false);
  });
});

describe("dispatch board hardening — dispatch integrity", () => {
  it("closed incident cannot receive dispatch or reopen; manual assignment refused", () => {
    const inc = seedIncident();
    const u = seedUnit();
    assert.equal(call("incident-status", ctxA, { id: inc.id, status: "resolved", assignedUnitId: u.id }).ok, false);
    assert.equal(call("incident-status", ctxA, { id: inc.id, status: "resolved" }).ok, true);
    assert.equal(call("dispatch-unit", ctxA, { incidentId: inc.id, unitId: u.id }).ok, false);
    assert.equal(call("incident-status", ctxA, { id: inc.id, status: "open" }).ok, false);
    const near = call("nearest-unit", ctxA, { incidentId: inc.id }).result;
    assert.equal(near.recommended, null);
    assert.equal(near.closed, true);
  });
  it("multi-unit: first clear does not resolve while second unit committed", () => {
    const inc = seedIncident({ lat: 41.7, lng: -73.9 });
    const a = seedUnit({ name: "TEST Amb A" });
    const b = seedUnit({ name: "TEST Amb B" });
    assert.equal(call("dispatch-unit", ctxA, { incidentId: inc.id, unitId: a.id }).ok, true);
    assert.equal(call("dispatch-unit", ctxA, { incidentId: inc.id, unitId: b.id }).ok, true);
    call("unit-status-advance", ctxA, { id: a.id, status: "en_route" });
    call("unit-status-advance", ctxA, { id: a.id, status: "on_scene" });
    call("unit-status-advance", ctxA, { id: a.id, status: "clear" });
    const board = call("dispatch-board", ctxA).result;
    assert.notEqual(board.incidents[0].status, "resolved");
    assert.equal(board.incidents[0].assignedUnitId, b.id);
    assert.deepEqual(board.incidents[0].assignedUnitIds, [b.id]);
  });
  it("kind-mismatch manual dispatch is named, cancel with active unit refused", () => {
    const inc = seedIncident();
    const eng = seedUnit({ name: "TEST Eng", kind: "fire_engine" });
    const d = call("dispatch-unit", ctxA, { incidentId: inc.id, unitId: eng.id });
    assert.equal(d.ok, true);
    assert.equal(d.result.kindMatch, false);
    assert.match(d.result.note, /different kind/);
    assert.equal(call("incident-status", ctxA, { id: inc.id, status: "cancelled" }).ok, false);
  });
  it("available unit cannot jump to dispatched without an assignment", () => {
    const u = seedUnit();
    const r = call("unit-status-advance", ctxA, { id: u.id, status: "dispatched" });
    assert.equal(r.ok, false);
    assert.deepEqual(r.result.allowed, ["out_of_service"]);
  });
});

describe("dispatch board hardening — calculators", () => {
  it("triageAssess refuses missing/garbage vitals instead of inventing a patient", () => {
    assert.equal(call("triageAssess", ctxA, {}, art({})).ok, false);
    assert.equal(call("triageAssess", ctxA, {}, art({ severity: 99, vitals: { breathing: "yes", conscious: true, pulse: -5 } })).ok, false);
    assert.equal(call("triageAssess", ctxA, {}, art({ severity: 1, vitals: { breathing: false, conscious: false, pulse: 0 } })).result.triageLevel, 1);
  });
  it("dispatchOptimize assigns each unit once and refuses garbage lists", () => {
    const r = call("dispatchOptimize", ctxA, {}, art({
      units: [{ name: "A", status: "available", distanceKm: 1 }],
      incidents: [{ description: "i1", priority: 1 }, { description: "i2", priority: 2 }],
    })).result;
    assert.equal(r.assignments.filter((a) => a.assignedUnit === "A").length, 1);
    assert.equal(r.assignments[1].assignedUnit, "NONE AVAILABLE");
    assert.equal(call("dispatchOptimize", ctxA, {}, art({ units: "x", incidents: [] })).ok, false);
  });
  it("incidentLog refuses future timestamps; average over recorded only", () => {
    const future = new Date(Date.now() + 86400000).toISOString();
    assert.equal(call("incidentLog", ctxA, {}, art({ incidents: [{ type: "medical", timestamp: future, responseMinutes: 5 }] })).ok, false);
    const now = new Date().toISOString();
    const r = call("incidentLog", ctxA, {}, art({ incidents: [{ type: "medical", timestamp: now }] })).result;
    assert.equal(r.avgResponseMinutes, null);
    assert.equal(r.responseUnrecorded, 1);
  });
  it("resourceReadiness refuses ready>total and missing supplies", () => {
    assert.equal(call("resourceReadiness", ctxA, {}, art({ resources: { vehicles: 2, vehiclesReady: 5, personnel: 10, personnelOnDuty: 5, suppliesPercent: 50 } })).ok, false);
    assert.equal(call("resourceReadiness", ctxA, {}, art({ resources: { vehicles: 2, vehiclesReady: 1, personnel: 10, personnelOnDuty: 5 } })).ok, false);
  });
});

describe("dispatch board hardening — import, poison, calendar, quakes", () => {
  it("import poison counts invalid and board stays clean; forged provenance stripped", () => {
    const imp = call("dispatch-import", ctxA, { export: { kind: "concord-public-safety-dispatch-board", version: 1, records: {
      incidents: [{ id: "inc_forge", summary: "Forge", kind: "bogus", priority: 99, status: "bogus", lat: 999, lng: 999, assignedUnitId: "ghost", createdAt: "2999-01-01T00:00:00Z", calendarEventId: "evt_forge" }],
      units: [{ id: "unit_forge", name: "ForgeU", kind: "bogus", status: "dispatched", assignedIncidentId: "ghost", lat: "41", lng: -73 }],
      events: [{ id: "ev_forge", incidentId: "ghost", kind: "created", detail: "x", at: "banana" }],
    } } }).result;
    assert.equal(imp.totalAdded, 0);
    assert.equal(imp.invalid.incidents + imp.invalid.units + imp.invalid.events, 3);
    const b = call("dispatch-board", ctxA).result;
    assert.equal(b.counts.incidents + b.counts.units, 0);
  });
  it("import reciprocal pair imports; non-reciprocal assignment invalid", () => {
    const now = new Date().toISOString();
    const imp = call("dispatch-import", ctxA, { export: { kind: "concord-public-safety-dispatch-board", records: {
      incidents: [{ id: "i1", summary: "A", kind: "fire", priority: 2, status: "dispatched", createdAt: now, assignedUnitId: "u1" }],
      units: [{ id: "u1", name: "U1", kind: "fire_engine", status: "dispatched", assignedIncidentId: "i1" }],
      events: [],
    } } }).result;
    assert.equal(imp.added.incidents, 1);
    assert.equal(imp.added.units, 1);
    const bad = call("dispatch-import", ctxA, { export: { kind: "concord-public-safety-dispatch-board", records: {
      incidents: [{ id: "i2", summary: "B", kind: "fire", priority: 2, status: "dispatched", createdAt: now, assignedUnitId: "ghost" }],
      units: [], events: [],
    } } }).result;
    assert.equal(bad.added.incidents, 0);
    assert.equal(bad.invalid.incidents, 1);
  });
  it("legacy poison records excluded and named; forged pointer is not coverage", () => {
    const inc = seedIncident();
    globalThis._concordSTATE.emergencyServicesLens.incidents.get("user_a").push(
      { id: "bad1", summary: "Poison", kind: "bogus", priority: 99, status: "open", createdAt: new Date().toISOString() });
    globalThis._concordSTATE.emergencyServicesLens.incidents.get("user_a")[0].assignedUnitId = "ghost";
    const b = call("dispatch-board", ctxA).result;
    assert.equal(b.counts.incidents, 1);
    assert.equal(b.invalidRecords.incidents, 1);
    assert.match(b.invalidNote, /excluded from every count/);
    assert.equal(b.queue[0].waitingUnassigned, true);
    assert.equal(b.incidents[0].id, inc.id);
  });
  it("calendar concurrent same-time sends create one event; naive/past refuse", async () => {
    const inc = seedIncident();
    let creates = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      creates++; await new Promise((r) => setTimeout(r, 20));
      return { ok: true, result: { event: { id: "evt1", title: "t" } } };
    }]]);
    const at = new Date(Date.now() + 3600000).toISOString();
    const [c1, c2] = await Promise.all([
      call("dispatch-calendar-incident", ctxA, { incidentId: inc.id, at }),
      call("dispatch-calendar-incident", ctxA, { incidentId: inc.id, at }),
    ]);
    assert.equal(creates, 1);
    assert.ok(c1.ok && c2.ok);
    assert.equal((await call("dispatch-calendar-incident", ctxA, { incidentId: inc.id, at: "2030-01-01T10:00:00" })).ok, false);
    assert.equal((await call("dispatch-calendar-incident", ctxA, { incidentId: inc.id, at: new Date(Date.now() - 86400000).toISOString() })).ok, false);
  });
  it("quakes garbage fields nulled, non-USGS url dropped, limit strict", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ metadata: { generated: Date.now() }, features: [
      { id: "q1", properties: { mag: "5", place: 42, time: Date.now() - 3600000, tsunami: "yes", url: "javascript:alert(1)" }, geometry: { coordinates: [999, 999, "deep"] } },
      { id: "q2", properties: { mag: 5, place: "Stale", time: "banana", tsunami: 0 }, geometry: { coordinates: [-73, 41, 10] } },
    ] }) });
    const q = await call("quakes-list", ctxA, { limit: 20 });
    assert.equal(q.ok, true);
    assert.equal(q.result.quakes[0].magnitude, null);
    assert.equal(q.result.quakes[0].url, null);
    assert.equal(q.result.quakes[0].lat, null);
    assert.ok(q.result.quakes[0].time);
    // A row with no honest event time is excluded + counted (cure2
    // past-day window), never listed with time null as a past-day quake.
    assert.equal(q.result.quakes.length, 1);
    assert.equal(q.result.invalidRows, 1);
    assert.equal((await call("quakes-list", ctxA, { limit: "banana" })).ok, false);
  });
  it("agency consent/join role strictness", () => {
    assert.equal(call("agency-mutual-aid-consent", ctxA, { orgId: "org_x", enabled: "false" }).ok, false);
    assert.equal(call("agency-join", ctxA, { orgId: "org_x", role: "chief" }).ok, false);
    assert.equal(call("agency-create", ctxA, { name: "A", visibility: "bogus" }).ok, false);
  });
});
