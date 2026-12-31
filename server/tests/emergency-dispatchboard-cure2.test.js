// Lens 29 cure2 pins (audit pass2): duplicate record identity in the
// coherent projection, post-close event exclusion so board/timeline/
// export agree with import, dispatchOptimize priority-first
// assignment, USGS quakes-list window/duplicate sanitisation and
// feed whitespace-variant id identity, plus residue adjudications
// (legacy clear stored status, Calendar strictly-future, consent
// revoke blocks new commits, agency-delete with own active dispatch).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerEmergencyServicesActions from "../domains/emergencyservices.js";
import { up as upWorldOrgs } from "../migrations/383_world_organizations.js";

const ACTIONS = new Map();
before(() => registerEmergencyServicesActions((d, n, f) => ACTIONS.set(n, f)));
const db = new Database(":memory:"); upWorldOrgs(db);
const U = (id) => ({ actor: { userId: id }, userId: id, db });
const ctx = U("u1"), ctx2 = U("u2");
const call = (n, c = ctx, p = {}, art) => ACTIONS.get(n)(c, art || { id: null, data: p, meta: {} }, p);
const art = (data) => ({ id: null, data, meta: {} });
const nowIso = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString();
const state = () => globalThis._concordSTATE.emergencyServicesLens;
function seed(key, incidents, units, events = []) {
  call("dispatch-board", ctx);
  const s = state();
  s.incidents.set(key, incidents); s.units.set(key, units);
  if (!s.eventLog) s.eventLog = new Map();
  s.eventLog.set(key, events);
}
const inc = (over = {}) => ({ id: "inc1", summary: "S", kind: "medical", priority: 1, location: "", lat: 41.7, lng: -73.9, status: "open", assignedUnitId: null, createdAt: nowIso(600000), closedAt: null, ...over });
const unit = (over = {}) => ({ id: "unit1", name: "Amb1", kind: "ambulance", status: "available", station: "", lat: 41.71, lng: -73.91, assignedIncidentId: null, ...over });
const payload = (records) => ({ export: { kind: "concord-public-safety-dispatch-board", version: 1, records } });
const qfeat = (id, over = {}) => ({ id, properties: { mag: 4.5, place: "Somewhere", time: Date.now() - 3600000, updated: Date.now() - 60000, tsunami: 0, url: "https://earthquake.usgs.gov/earthquakes/eventpage/x", ...over }, geometry: { coordinates: [-73, 41, 10] } });

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("offline"); };
  delete globalThis.__concordLensActions;
});

describe("cure2 P2-1 duplicate record identity", () => {
  it("one unit id cannot cover two incidents or double-count the roster", () => {
    seed("u1",
      [inc({ id: "i1", status: "dispatched", assignedUnitId: "dupu" }),
       inc({ id: "i2", summary: "T", status: "dispatched", assignedUnitId: "dupu" })],
      [unit({ id: "dupu", status: "dispatched", assignedIncidentId: "i1" }),
       unit({ id: "dupu", name: "Amb1clone", status: "dispatched", assignedIncidentId: "i2" })]);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.units, 1);
    assert.equal(b.counts.unassignedOpen, 1);
    assert.equal(b.invalidRecords.units, 1);
    assert.equal(b.invalidRecords.incidents, 0);
    assert.equal(call("unit-list").result.count, 1);
    assert.equal(call("triage-queue").result.unassigned, 1);
  });
  it("duplicate incident and event ids board once, counted invalid", () => {
    seed("u1", [inc(), inc({ summary: "Clone" })], [],
      [{ id: "ev1", incidentId: "inc1", kind: "created", detail: "x", at: nowIso(600000) },
       { id: "ev1", incidentId: "inc1", kind: "created", detail: "clone", at: nowIso(600000) }]);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.incidents, 1);
    assert.equal(b.invalidRecords.incidents, 1);
    assert.equal(b.recentEvents.length, 1);
    assert.equal(b.invalidRecords.events, 1);
    assert.equal(call("incident-list").result.count, 1);
  });
  it("whitespace-padded record ids are incoherent, excluded and counted", () => {
    seed("u1", [inc({ id: " inc1" })], [unit({ id: "unit1 " })],
      [{ id: " ev1", incidentId: "inc1", kind: "created", detail: "x", at: nowIso(600000) }]);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.incidents, 0);
    assert.equal(b.counts.units, 0);
    assert.equal(b.invalidRecords.incidents, 1);
    assert.equal(b.invalidRecords.units, 1);
    assert.equal(b.invalidRecords.events, 1);
  });
  it("export of a duplicate-identity scope reimports clean, ids unique", () => {
    seed("u1", [inc(), inc({ summary: "Clone" })], [unit(), unit({ name: "Clone" })]);
    const exp = call("dispatch-export").result.export;
    assert.equal(exp.records.incidents.length, 1);
    assert.equal(exp.records.units.length, 1);
    globalThis._concordSTATE = { dtus: new Map() };
    const re = call("dispatch-import", ctx, { export: exp }).result;
    assert.deepEqual(re.invalid, { incidents: 0, units: 0, events: 0 });
    assert.equal(re.added.incidents, 1);
    assert.equal(re.added.units, 1);
  });
});

describe("cure2 P2-2 post-close events", () => {
  it("post-close event excluded from board/timeline and counted; export round-trips", () => {
    seed("u1", [inc({ status: "resolved", closedAt: nowIso(60000) })], [],
      [{ id: "ev1", incidentId: "inc1", kind: "created", detail: "x", at: nowIso(600000) },
       { id: "ev2", incidentId: "inc1", kind: "dispatched", detail: "GhostUnit assigned after close", at: nowIso(10000) }]);
    const b = call("dispatch-board").result;
    assert.equal(b.recentEvents.length, 1);
    assert.equal(b.invalidRecords.events, 1);
    assert.equal(call("incident-timeline", ctx, { incidentId: "inc1" }).result.eventCount, 1);
    const exp = call("dispatch-export").result.export;
    assert.equal(exp.records.events.length, 1);
    globalThis._concordSTATE = { dtus: new Map() };
    const re = call("dispatch-import", ctx, { export: exp }).result;
    assert.equal(re.invalid.events, 0);
    assert.equal(re.added.events, 1);
  });
  it("closing event inside the 5s allowance still boards and round-trips", () => {
    const closedAt = Date.now() - 60000;
    seed("u1", [inc({ status: "resolved", closedAt: new Date(closedAt).toISOString() })], [],
      [{ id: "ev1", incidentId: "inc1", kind: "unit_status", detail: "Incident resolved by operator record", at: new Date(closedAt + 3000).toISOString() }]);
    const b = call("dispatch-board").result;
    assert.equal(b.recentEvents.length, 1);
    assert.equal(b.invalidRecords.events, 0);
  });
});

describe("cure2 P2-3 dispatchOptimize priority", () => {
  it("sole unit goes to the P1, not the first-listed P5; basis names priority order", () => {
    const opt = call("dispatchOptimize", ctx, {}, art({
      units: [{ name: "A", status: "available", distanceKm: 1 }],
      incidents: [{ description: "routine", priority: 5 }, { description: "critical", priority: 1 }],
    }));
    assert.equal(opt.ok, true);
    assert.equal(opt.result.assignments.find((a) => a.priority === 1).assignedUnit, "A");
    assert.equal(opt.result.assignments.find((a) => a.priority === 5).assignedUnit, "NONE AVAILABLE");
    assert.match(opt.result.basis, /priority/i);
  });
  it("higher priority takes the nearest unit; same priority keeps listed order", () => {
    const opt = call("dispatchOptimize", ctx, {}, art({
      units: [{ name: "Far", status: "available", distanceKm: 100 }, { name: "Near", status: "available", distanceKm: 1 }],
      incidents: [{ description: "routine", priority: 5 }, { description: "critical", priority: 1 }],
    }));
    assert.equal(opt.result.assignments.find((a) => a.priority === 1).assignedUnit, "Near");
    assert.equal(opt.result.assignments.find((a) => a.priority === 5).assignedUnit, "Far");
    const tie = call("dispatchOptimize", ctx, {}, art({
      units: [{ name: "Far", status: "available", distanceKm: 100 }, { name: "Near", status: "available", distanceKm: 1 }],
      incidents: [{ description: "i1", priority: 1 }, { description: "i2", priority: 1 }],
    }));
    assert.equal(tie.result.assignments[0].assignedUnit, "Near");
    assert.equal(tie.result.assignments[1].assignedUnit, "Far");
  });
});

describe("cure2 P2-4 USGS list window/identity + feed id", () => {
  it("quakes-list excludes stale/future/duplicate rows, counted invalid", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      features: [qfeat("old", { time: 1000 }), qfeat("future", { time: Date.now() + 12 * 3600000 }),
        qfeat("stale2d", { time: Date.now() - 2 * 86400000 }), qfeat("dup"), qfeat(" dup ")],
      metadata: { generated: Date.now() },
    }) });
    const q = await call("quakes-list", ctx, { limit: 10 });
    assert.equal(q.ok, true);
    assert.deepEqual(q.result.quakes.map((x) => x.id), ["dup"]);
    assert.equal(q.result.invalidRows, 4);
    assert.ok(q.result.quakes.every((x) => x.time && Date.now() - new Date(x.time).getTime() < 86400000));
  });
  it("feed whitespace-variant id ingests once; trimmed id is the identity", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      features: [qfeat(" a"), qfeat("a"), qfeat("b", { tsunami: "yes" })],
    }) });
    const titles = [];
    const feedCtx = { ...U("u1"), macro: { run: async (d, n, p) => { titles.push(p.meta.quakeId); return { ok: true, dtu: { id: "d" + titles.length } }; } } };
    const fd = await call("feed", feedCtx, { limit: 10 });
    assert.equal(fd.result.ingested, 1);
    assert.equal(fd.result.skippedInvalid, 1);
    assert.deepEqual(titles, ["a"]);
  });
});

describe("cure2 residue adjudications", () => {
  it("legacy stored clear status is incoherent: excluded, counted, not importable", () => {
    seed("u1", [], [unit({ status: "clear" })]);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.units, 0);
    assert.equal(b.invalidRecords.units, 1);
    const imp = call("dispatch-import", ctx2, payload({ incidents: [], units: [unit({ status: "clear" })], events: [] })).result;
    assert.equal(imp.added.units, 0);
    assert.equal(imp.invalid.units, 1);
  });
  it("Calendar follow-up must be strictly future (no past grace)", async () => {
    const ci = call("incident-create-geo", ctx, { summary: "Cal", kind: "other", priority: 3 }).result.incident;
    let creates = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { creates++; return { ok: true, result: { event: { id: "e" + creates } } }; }]]);
    assert.equal((await call("dispatch-calendar-incident", ctx, { incidentId: ci.id, at: new Date(Date.now() - 4 * 60000).toISOString() })).ok, false);
    assert.equal(creates, 0);
    assert.equal((await call("dispatch-calendar-incident", ctx, { incidentId: ci.id, at: new Date(Date.now() + 3600000).toISOString() })).ok, true);
  });
  it("consent revoke blocks new mutual commits; committed coverage stands", () => {
    const chiefA = U("chiefA"), chiefB = U("chiefB");
    const orgA = call("agency-create", chiefA, { name: "Agency A", visibility: "open" }).result.organization.id;
    const orgB = call("agency-create", chiefB, { name: "Agency B", visibility: "open" }).result.organization.id;
    call("agency-mutual-aid-consent", chiefB, { orgId: orgB, enabled: true });
    const incident = call("incident-create-geo", chiefA, { orgId: orgA, summary: "Fire", kind: "fire", priority: 1 }).result.incident;
    const u1 = call("unit-add", chiefB, { orgId: orgB, name: "Engine1", kind: "fire_engine" }).result.unit;
    const u2 = call("unit-add", chiefB, { orgId: orgB, name: "Engine2", kind: "fire_engine" }).result.unit;
    const share = call("mutual-aid-share", chiefA, { sourceOrgId: orgA, targetOrgId: orgB, incidentId: incident.id }).result.share;
    assert.equal(call("mutual-aid-commit-unit", chiefB, { shareId: share.id, unitId: u1.id }).ok, true);
    call("agency-mutual-aid-consent", chiefB, { orgId: orgB, enabled: false });
    assert.equal(call("mutual-aid-commit-unit", chiefB, { shareId: share.id, unitId: u2.id }).ok, false);
    const b = call("dispatch-board", chiefA, { orgId: orgA }).result;
    assert.equal(b.counts.unassignedOpen, 0);
  });
  it("agency-delete refused while an own unit is actively dispatched", () => {
    const chiefA = U("chiefA");
    const orgA = call("agency-create", chiefA, { name: "Agency A", visibility: "open" }).result.organization.id;
    const incident = call("incident-create-geo", chiefA, { orgId: orgA, summary: "Fire", kind: "fire", priority: 1 }).result.incident;
    const u1 = call("unit-add", chiefA, { orgId: orgA, name: "Engine1", kind: "fire_engine" }).result.unit;
    assert.equal(call("dispatch-unit", chiefA, { orgId: orgA, incidentId: incident.id, unitId: u1.id }).ok, true);
    assert.equal(call("agency-delete", chiefA, { orgId: orgA }).ok, false);
    call("unit-status-advance", chiefA, { orgId: orgA, id: u1.id, status: "available" });
    assert.equal(call("agency-delete", chiefA, { orgId: orgA }).ok, true);
  });
});
