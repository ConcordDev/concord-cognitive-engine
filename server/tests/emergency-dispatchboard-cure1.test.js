// Lens 29 cure1 pins (audit pass1): effective assignment in every
// projection, stored-record coherence, reciprocal import both
// directions + event timing/provenance, export round-trip, mutual-aid
// source visibility/guards, USGS unknown/window/claim/anon, offset-date
// rollover + Calendar throw containment, unrounded readiness bands,
// last-chief guard, and residue (kind while dispatched, optimize
// ETA/duplicate names, triage category honesty).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerEmergencyServicesActions from "../domains/emergencyservices.js";
import { up as upWorldOrgs } from "../migrations/383_world_organizations.js";

const ACTIONS = new Map();
before(() => registerEmergencyServicesActions((d, n, f) => ACTIONS.set(n, f)));
const db = new Database(":memory:"); upWorldOrgs(db);
const U = (id) => ({ actor: { userId: id }, userId: id, db });
const ctx = U("u1"), ctx2 = U("u2"), anon = U("anon");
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

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("offline"); };
  delete globalThis.__concordLensActions;
});

describe("cure1 P2-1/P2-2 effective assignment + coherence", () => {
  it("forged pointer is unassigned in queue/alerts/list/map/board", () => {
    seed("u1", [inc({ assignedUnitId: "ghost" })], []);
    const tq = call("triage-queue").result;
    assert.equal(tq.unassigned, 1); assert.equal(tq.slaBreaches, 1);
    assert.equal(tq.queue[0].assignedUnitId, null);
    const aa = call("active-alerts").result;
    assert.equal(aa.slaBreaches, 1); assert.equal(aa.alerts[0].assignedUnitId, null);
    assert.equal(call("incident-list").result.incidents[0].assignedUnitId, null);
    assert.equal(call("map-state").result.incidentPins[0].assignedUnitId, null);
    assert.equal(call("dispatch-board").result.counts.unassignedOpen, 1);
  });
  it("closedAt-incoherent legacy incidents excluded and counted", () => {
    seed("u1", [
      inc({ id: "c1", status: "resolved", closedAt: null }),
      inc({ id: "c2", status: "open", closedAt: nowIso(1000) }),
      inc({ id: "c3", status: "resolved", createdAt: nowIso(1000), closedAt: nowIso(600000) }),
    ], []);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.incidents, 0);
    assert.equal(b.invalidRecords.incidents, 3);
  });
  it("dispatched-with-no-unit and active-ghost-unit excluded and counted", () => {
    seed("u1", [inc({ status: "dispatched", assignedUnitId: "ghost" })], []);
    let b = call("dispatch-board").result;
    assert.equal(b.counts.incidents, 0);
    assert.equal(b.invalidRecords.incidents, 1);
    seed("u1", [], [unit({ status: "dispatched", assignedIncidentId: "ghost" })]);
    b = call("dispatch-board").result;
    assert.equal(b.counts.units, 0);
    assert.equal(b.invalidRecords.units, 1);
    // non-active unit still pointing at an incident is incoherent too
    seed("u1", [inc()], [unit({ status: "available", assignedIncidentId: "inc1" })]);
    b = call("dispatch-board").result;
    assert.equal(b.counts.units, 0);
    assert.equal(b.invalidRecords.units, 1);
  });
});

describe("cure1 P2-3/P2-4 import reciprocity, provenance, export round-trip", () => {
  it("unit->incident nonreciprocal imports invalid (existing + same-file)", () => {
    const base = call("incident-create-geo", ctx, { summary: "Base", kind: "medical", priority: 2 }).result.incident;
    let r = call("dispatch-import", ctx, payload({ incidents: [], units: [{ id: "unit_imp", name: "Imp", kind: "ambulance", status: "dispatched", station: "", assignedIncidentId: base.id }], events: [] })).result;
    assert.equal(r.added.units, 0); assert.equal(r.invalid.units, 1);
    globalThis._concordSTATE = { dtus: new Map() };
    r = call("dispatch-import", ctx, payload({
      incidents: [{ id: "inc_a", summary: "A", kind: "medical", priority: 2, status: "open", createdAt: nowIso(60000), assignedUnitId: null }],
      units: [{ id: "unit_a", name: "A1", kind: "ambulance", status: "dispatched", station: "", assignedIncidentId: "inc_a" }],
      events: [],
    })).result;
    assert.equal(r.added.units, 0); assert.equal(r.invalid.units, 1);
  });
  it("pre-creation and mutual-aid provenance events import invalid", () => {
    const r = call("dispatch-import", ctx, payload({
      incidents: [{ id: "inc_e", summary: "E", kind: "medical", priority: 2, status: "open", createdAt: nowIso(60000), assignedUnitId: null }],
      units: [],
      events: [
        { id: "ev_early", incidentId: "inc_e", kind: "created", detail: "before", at: nowIso(3600000) },
        { id: "ev_ma", incidentId: "inc_e", kind: "mutual_aid_unit_committed", detail: "Forged committed", at: nowIso(1000) },
        { id: "ev_ok", incidentId: "inc_e", kind: "created", detail: "ok", at: nowIso(30000) },
      ],
    })).result;
    assert.equal(r.added.events, 1);
    assert.equal(r.invalid.events, 2);
  });
  it("export with forged pointer reimports clean; deleted incident leaves no orphan events", () => {
    seed("u1", [inc({ assignedUnitId: "ghost" })], [], [{ id: "ev1", incidentId: "inc1", kind: "created", detail: "x", at: nowIso(1000) }]);
    const exp = call("dispatch-export").result.export;
    assert.equal(exp.records.incidents[0].assignedUnitId, null);
    globalThis._concordSTATE = { dtus: new Map() };
    const re = call("dispatch-import", ctx, { export: exp }).result;
    assert.equal(re.invalid.incidents + re.invalid.units + re.invalid.events, 0);
    globalThis._concordSTATE = { dtus: new Map() };
    const di = call("incident-create-geo", ctx, { summary: "Del", kind: "other", priority: 4 }).result.incident;
    assert.equal(call("incident-delete", ctx, { id: di.id }).ok, true);
    const exp2 = call("dispatch-export").result.export;
    assert.equal(exp2.records.events.length, 0);
    assert.equal(call("dispatch-board").result.recentEvents.length, 0);
  });
  it("multi-unit export round-trips clean", () => {
    const i = call("incident-create-geo", ctx, { summary: "M", kind: "medical", priority: 1 }).result.incident;
    const a = call("unit-add", ctx, { name: "A", kind: "ambulance" }).result.unit;
    const b = call("unit-add", ctx, { name: "B", kind: "ambulance" }).result.unit;
    call("dispatch-unit", ctx, { incidentId: i.id, unitId: a.id });
    call("dispatch-unit", ctx, { incidentId: i.id, unitId: b.id });
    const exp = call("dispatch-export").result.export;
    globalThis._concordSTATE = { dtus: new Map() };
    const re = call("dispatch-import", ctx2, { export: exp }).result;
    assert.equal(re.invalid.incidents + re.invalid.units + re.invalid.events, 0, JSON.stringify(re));
    assert.equal(call("dispatch-board", ctx2).result.incidents[0].assignedUnitIds.length, 2);
  });
});

describe("cure1 P2-5/P2-9 mutual aid + chief guard", () => {
  function mutualSetup() {
    const chiefA = U("chiefA"), chiefB = U("chiefB");
    const orgA = call("agency-create", chiefA, { name: "Agency A", visibility: "open" }).result.organization.id;
    const orgB = call("agency-create", chiefB, { name: "Agency B", visibility: "open" }).result.organization.id;
    call("agency-mutual-aid-consent", chiefB, { orgId: orgB, enabled: true });
    const aInc = call("incident-create-geo", chiefA, { orgId: orgA, summary: "A med", kind: "medical", priority: 1, lat: 41.7, lng: -73.9 }).result.incident;
    const bUnit = call("unit-add", chiefB, { orgId: orgB, name: "B Patrol", kind: "patrol" }).result.unit;
    const share = call("mutual-aid-share", chiefA, { sourceOrgId: orgA, targetOrgId: orgB, incidentId: aInc.id }).result.share;
    return { chiefA, chiefB, orgA, orgB, aInc, bUnit, share };
  }
  it("source sees mutual coverage; kind named; close/delete guarded; export round-trips", () => {
    const { chiefA, chiefB, orgA, orgB, aInc, bUnit, share } = mutualSetup();
    const commit = call("mutual-aid-commit-unit", chiefB, { shareId: share.id, unitId: bUnit.id });
    assert.equal(commit.ok, true);
    assert.equal(commit.result.kindMatch, false);
    assert.match(commit.result.note, /different kind/);
    const aBoard = call("dispatch-board", chiefA, { orgId: orgA }).result;
    assert.equal(aBoard.counts.unassignedOpen, 0);
    assert.equal(aBoard.counts.boardRuleBreaches, 0);
    assert.equal(aBoard.queue[0].assignedUnitId, bUnit.id);
    assert.match(JSON.stringify(aBoard.queue[0].assignedUnits), /B Patrol/);
    assert.equal(call("incident-status", chiefA, { orgId: orgA, id: aInc.id, status: "resolved" }).ok, false);
    assert.equal(call("agency-delete", chiefA, { orgId: orgA }).ok, false);
    assert.equal(call("agency-delete", chiefB, { orgId: orgB }).ok, false);
    // target export: mutual commitment provenance not carried, reimports clean
    const expB = call("dispatch-export", chiefB, { orgId: orgB }).result.export;
    const reB = call("dispatch-import", U("fresh"), { export: expB }).result;
    assert.equal(reB.invalid.units, 0, JSON.stringify([expB.records.units, reB]));
    // source export also round-trips (mutual coverage not carried)
    const expA = call("dispatch-export", chiefA, { orgId: orgA }).result.export;
    const reA = call("dispatch-import", U("fresh2"), { export: expA }).result;
    assert.equal(reA.invalid.incidents + reA.invalid.units + reA.invalid.events, 0, JSON.stringify(reA));
    // recall refused while unit still committed; stand-down ends coverage
    assert.equal(call("mutual-aid-recall", chiefA, { shareId: share.id }).ok, false);
    assert.equal(call("unit-status-advance", chiefB, { orgId: orgB, id: bUnit.id, status: "available" }).ok, true);
    const after = call("dispatch-board", chiefA, { orgId: orgA }).result;
    assert.equal(after.counts.unassignedOpen, 1);
    assert.equal(after.queue[0].status, "open");
  });
  it("chief cannot self-demote leaving no chief", () => {
    const orgC = call("agency-create", U("chiefC"), { name: "Agency C", visibility: "open" }).result.organization.id;
    const r = call("agency-set-role", U("chiefC"), { orgId: orgC, targetUserId: "chiefC", role: "trainee" });
    assert.equal(r.ok, false);
    const members = call("agency-members", U("chiefC"), { orgId: orgC }).result.members;
    assert.ok(members.some((m) => m.emsRole === "chief"));
  });
});

describe("cure1 P2-6 USGS/feed", () => {
  it("tsunami garbage reads unknown, not no-flag", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ metadata: { generated: Date.now() }, features: [
      { id: "q1", properties: { mag: 5, place: "Somewhere", time: Date.now(), updated: Date.now(), tsunami: "yes", url: "https://earthquake.usgs.gov/x" }, geometry: { coordinates: [-73, 41, 10] } },
      { id: "q2", properties: { mag: 5, place: "Else", time: Date.now(), updated: Date.now(), tsunami: 0 }, geometry: { coordinates: [-73, 41, 10] } },
    ] }) });
    const q = await call("quakes-list", ctx, { limit: 20 });
    assert.equal(q.result.quakes[0].tsunamiFlag, null);
    assert.equal(q.result.quakes[1].tsunamiFlag, false);
  });
  it("feed refuses epoch-negative/future, concurrent dup, and anon", async () => {
    let creates = [];
    const feedCtx = { ...U("u1"), macro: { run: async () => { creates.push(1); return { ok: true, dtu: { id: "d" + creates.length } }; } } };
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ features: [
      { id: "qneg", properties: { mag: 5, place: "Old", time: -86400000, tsunami: 0 } },
      { id: "qfut", properties: { mag: 5, place: "Future", time: Date.now() + 12 * 3600000, tsunami: 0 } },
    ] }) });
    let f = await call("feed", feedCtx, { limit: 5 });
    assert.equal(f.result.ingested, 0); assert.equal(creates.length, 0);
    globalThis._concordSTATE = { dtus: new Map() }; creates = [];
    const slowCtx = { ...U("u1"), macro: { run: async () => { await new Promise((r) => setTimeout(r, 25)); creates.push(1); return { ok: true, dtu: { id: "d" + creates.length } }; } } };
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ features: [{ id: "qdup", properties: { mag: 5, place: "Here", time: Date.now(), tsunami: 0 } }] }) });
    await Promise.all([call("feed", slowCtx, { limit: 5 }), call("feed", slowCtx, { limit: 5 })]);
    assert.equal(creates.length, 1);
    assert.equal((await call("feed", anon, { limit: 5 })).ok, false);
  });
});

describe("cure1 P2-7/P2-8 dates, calendar throw, readiness", () => {
  it("Feb-30 offset dates refuse everywhere; calendar throw contained", async () => {
    const ci = call("incident-create-geo", ctx, { summary: "Cal", kind: "other", priority: 3 }).result.incident;
    let creates = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { creates++; return { ok: true, result: { event: { id: "e" + creates } } }; }]]);
    assert.equal((await call("dispatch-calendar-incident", ctx, { incidentId: ci.id, at: "2027-02-30T10:00:00+05:00" })).ok, false);
    assert.equal(creates, 0);
    assert.equal(call("incidentLog", ctx, {}, art({ incidents: [{ type: "medical", timestamp: "2025-02-30T10:00:00+05:00" }] })).ok, false);
    const imp = call("dispatch-import", ctx, payload({ incidents: [{ id: "inc_off", summary: "Off", kind: "other", priority: 3, status: "open", createdAt: "2025-02-30T10:00:00+05:00", assignedUnitId: null }], units: [], events: [] })).result;
    assert.equal(imp.added.incidents, 0); assert.equal(imp.invalid.incidents, 1);
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { throw new Error("boom"); }]]);
    const r = await call("dispatch-calendar-incident", ctx, { incidentId: ci.id, at: new Date(Date.now() + 3600000).toISOString() });
    assert.equal(r.ok, false);
  });
  it("readiness band from unrounded ratio", () => {
    seed("u1", [], Array.from({ length: 200 }, (_, i) => unit({ id: "u" + i, name: "U" + i, status: i < 119 ? "available" : "out_of_service" })));
    let rd = call("dispatch-board").result.readiness;
    assert.doesNotMatch(rd.statusWords, /^Ready/);
    seed("u1", [], Array.from({ length: 200 }, (_, i) => unit({ id: "u" + i, name: "U" + i, status: i < 59 ? "available" : "out_of_service" })));
    rd = call("dispatch-board").result.readiness;
    assert.match(rd.statusWords, /thin/);
  });
});

describe("cure1 residue", () => {
  it("unit kind change while dispatched refused", () => {
    const amb = call("unit-add", ctx, { name: "Amb", kind: "ambulance" }).result.unit;
    const med = call("incident-create-geo", ctx, { summary: "Med", kind: "medical", priority: 1 }).result.incident;
    call("dispatch-unit", ctx, { incidentId: med.id, unitId: amb.id });
    assert.equal(call("unit-update", ctx, { id: amb.id, kind: "patrol" }).ok, false);
    assert.equal(call("unit-update", ctx, { id: amb.id, name: "Amb 2" }).ok, true);
  });
  it("optimize ETA floor and duplicate names refused", () => {
    const opt = call("dispatchOptimize", ctx, {}, art({ units: [{ name: "A", status: "available", distanceKm: 0 }], incidents: [{ description: "i", priority: 1 }] }));
    assert.equal(opt.ok, true);
    assert.notEqual(opt.result.assignments[0].eta, "0 minutes");
    const dup = call("dispatchOptimize", ctx, {}, art({
      units: [{ name: "A", status: "available", distanceKm: 1 }, { name: "a", status: "available", distanceKm: 2 }],
      incidents: [{ description: "i1", priority: 1 }],
    }));
    assert.equal(dup.ok, false);
  });
  it("triage severity scale named; no unreachable BLACK category claimed", () => {
    const r = call("triageAssess", ctx, {}, art({ severity: 5, vitals: { breathing: true, conscious: true, pulse: 80 } })).result;
    assert.equal(r.triageLevel, 4);
    assert.match(r.basis, /1 most severe/);
    assert.match(r.basis, /expectant/i);
    assert.doesNotMatch(JSON.stringify(r), /BLACK/);
  });
});
