// Lens 29 cure4 pins (audit pass4): incident/unit identity is
// claimed by the first COHERENT record (uniqueness after coherence,
// like events), so an incoherent-first duplicate never loses its
// valid twin and import against coherence-excluded poison boards
// what it reports added; canonical share scoring counts only
// reciprocated commitments (unreciprocated committedUnits length
// never outranks a real target); incident-delete pointer clearing
// is scoped to own non-mutual units, so deleting a same-id incident
// in the target scope cannot cut source/third-agency coverage.
// Residue: a quakes-list row with garbage magnitude/place does not
// claim its id against a later fully-stated twin.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerEmergencyServicesActions from "../domains/emergencyservices.js";
import { up as upWorldOrgs } from "../migrations/383_world_organizations.js";

const ACTIONS = new Map();
before(() => registerEmergencyServicesActions((d, n, f) => ACTIONS.set(n, f)));
const db = new Database(":memory:"); upWorldOrgs(db);
const U = (id) => ({ actor: { userId: id }, userId: id, db });
const ctx = U("u1");
const call = (n, c = ctx, p = {}, art) => ACTIONS.get(n)(c, art || { id: null, data: p, meta: {} }, p);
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
const board = (c = ctx, p = {}) => call("dispatch-board", c, p).result;

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("offline"); };
  delete globalThis.__concordLensActions;
});

function mutualSetup() {
  const chiefA = U("chiefA"), chiefB = U("chiefB"), chiefC = U("chiefC");
  const orgA = call("agency-create", chiefA, { name: "Agency A", visibility: "open" }).result.organization.id;
  const orgB = call("agency-create", chiefB, { name: "Agency B", visibility: "open" }).result.organization.id;
  const orgC = call("agency-create", chiefC, { name: "Agency C", visibility: "open" }).result.organization.id;
  call("agency-mutual-aid-consent", chiefB, { orgId: orgB, enabled: true });
  call("agency-mutual-aid-consent", chiefC, { orgId: orgC, enabled: true });
  const incident = call("incident-create-geo", chiefA, { orgId: orgA, summary: "Fire", kind: "fire", priority: 1 }).result.incident;
  const eng = call("unit-add", chiefB, { orgId: orgB, name: "Engine1", kind: "fire_engine" }).result.unit;
  const eng2 = call("unit-add", chiefB, { orgId: orgB, name: "Engine2", kind: "fire_engine" }).result.unit;
  const share = call("mutual-aid-share", chiefA, { sourceOrgId: orgA, targetOrgId: orgB, incidentId: incident.id }).result.share;
  return { chiefA, chiefB, chiefC, orgA, orgB, orgC, incident, eng, eng2, share };
}

describe("cure4 P2-1 incident/unit uniqueness after coherence", () => {
  it("duplicate incident incoherent-first (dispatched ghost): valid open twin boards, twin counted", () => {
    seed("u1", [inc({ status: "dispatched", assignedUnitId: "ghost" }), inc({ summary: "Valid twin" })], []);
    const b = board();
    assert.equal(b.counts.incidents, 1);
    assert.equal(b.queue[0]?.summary, "Valid twin");
    assert.equal(b.invalidRecords.incidents, 1);
  });
  it("duplicate unit incoherent-first (dispatched to missing): valid available twin boards", () => {
    seed("u1", [inc()], [unit({ status: "dispatched", assignedIncidentId: "missing" }), unit({ name: "Valid twin" })]);
    const b = board();
    assert.equal(b.counts.units, 1);
    assert.equal(b.counts.availableUnits, 1);
    assert.equal(b.invalidRecords.units, 1);
  });
  it("duplicate unit non-active-pointer-first: valid available twin boards", () => {
    seed("u1", [inc()], [unit({ status: "out_of_service", assignedIncidentId: "inc1" }), unit({ name: "Valid twin" })]);
    const b = board();
    assert.equal(b.counts.units, 1);
    assert.equal(b.counts.availableUnits, 1);
    assert.equal(b.invalidRecords.units, 1);
  });
  it("duplicate unit dispatched to a closed incident first: available twin boards", () => {
    seed("u1", [inc({ status: "resolved", closedAt: nowIso(60000) })],
      [unit({ status: "dispatched", assignedIncidentId: "inc1" }), unit({ name: "Valid twin" })]);
    const b = board();
    assert.equal(b.counts.units, 1);
    assert.equal(b.counts.availableUnits, 1);
    assert.equal(b.invalidRecords.units, 1);
  });
  it("import valid incident colliding with coherence-excluded poison boards what it reports", () => {
    seed("u1", [inc({ status: "dispatched", assignedUnitId: "ghost" })], []);
    const imp = call("dispatch-import", ctx, payload({ incidents: [inc({ summary: "Imported valid" })], units: [], events: [] })).result;
    assert.equal(imp.added.incidents, 1);
    const b = board();
    assert.equal(b.counts.incidents, 1);
    assert.equal(b.queue[0]?.summary, "Imported valid");
    assert.equal(b.invalidRecords.incidents, 1);
  });
  it("import valid unit colliding with coherence-excluded poison boards what it reports", () => {
    seed("u1", [inc()], [unit({ status: "dispatched", assignedIncidentId: "missing" })]);
    const imp = call("dispatch-import", ctx, payload({ incidents: [], units: [unit({ name: "Imported valid" })], events: [] })).result;
    assert.equal(imp.added.units, 1);
    const b = board();
    assert.equal(b.counts.units, 1);
    assert.equal(b.counts.availableUnits, 1);
    assert.equal(b.invalidRecords.units, 1);
  });
  it("first coherent record still claims the identity (available-first clone never covers)", () => {
    seed("u1", [inc({ status: "dispatched", assignedUnitId: "unit1" })],
      [unit(), unit({ name: "Clone", status: "dispatched", assignedIncidentId: "inc1" })]);
    const b = board();
    assert.equal(b.counts.units, 1);
    assert.equal(b.counts.availableUnits, 1);
    assert.equal(b.queue[0].assignedUnitIds.length, 0);
    assert.equal(b.counts.unassignedOpen, 1);
    assert.equal(b.invalidRecords.units, 1);
  });
  it("mutual coverage: incoherent twin first on target roster does not block the committed unit", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    state().units.get(`org:${m.orgB}`).unshift(
      { ...m.eng, name: "Poison", status: "dispatched", assignedIncidentId: "missing", mutualAidShareId: null });
    const bA = board(m.chiefA, { orgId: m.orgA });
    assert.equal(bA.queue[0]?.assignedUnitIds.length, 1);
    assert.equal(bA.counts.unassignedOpen, 0);
    const bB = board(m.chiefB, { orgId: m.orgB });
    assert.equal(bB.invalidRecords.units, 1);
  });
});

describe("cure4 P2-2 canonical share score: reciprocated commitments only", () => {
  it("duplicate active share with five ghost commitments does not outrank the first real target", () => {
    const m = mutualSetup();
    const active = state().mutualAid.find((r) => r.id === m.share.id);
    const fake = { ...active, targetOrgId: m.orgC, targetOrgName: "Agency C",
      committedUnits: [{ unitId: "ghost1" }, { unitId: "ghost2" }, { unitId: "ghost3" }, { unitId: "ghost4" }, { unitId: "ghost5" }] };
    state().mutualAid = [active, fake];
    assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs.length, 1);
    assert.equal(call("mutual-aid-list", m.chiefC, { orgId: m.orgC }).result.sharedWithUs.length, 0);
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true);
    assert.equal(board(m.chiefA, { orgId: m.orgA }).counts.unassignedOpen, 0);
  });
  it("ghost commitments on a recalled duplicate never outrank an active share", () => {
    const m = mutualSetup();
    const active = state().mutualAid.find((r) => r.id === m.share.id);
    const recalledGhost = { ...active, status: "recalled", recalledAt: nowIso(1000),
      committedUnits: [{ unitId: "g1" }, { unitId: "g2" }, { unitId: "g3" }, { unitId: "g4" }, { unitId: "g5" }] };
    state().mutualAid = [recalledGhost, active];
    assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs[0]?.status, "active");
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true);
  });
  it("a reciprocated commitment still outranks a ghost-inflated duplicate placed first", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const committed = state().mutualAid.find((r) => r.id === m.share.id);
    const fake = { ...committed, targetOrgId: m.orgC, targetOrgName: "Agency C",
      committedUnits: [{ unitId: "g1" }, { unitId: "g2" }, { unitId: "g3" }, { unitId: "g4" }, { unitId: "g5" }] };
    state().mutualAid = [fake, committed];
    assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs.length, 1);
    assert.equal(call("mutual-aid-list", m.chiefC, { orgId: m.orgC }).result.sharedWithUs.length, 0);
    assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 1);
  });
});

describe("cure4 P2-3 cross-scope incident-delete pointer clearing", () => {
  it("target deleting its own import-created same-id incident does not cut A/C mutual coverage", () => {
    const m = mutualSetup();
    const impB = call("dispatch-import", m.chiefB, { orgId: m.orgB, ...payload({ incidents: [inc({ id: m.incident.id, summary: "B own" })], units: [], events: [] }) }).result;
    const impC = call("dispatch-import", m.chiefC, { orgId: m.orgC, ...payload({ incidents: [inc({ id: m.incident.id, summary: "C own" })], units: [], events: [] }) }).result;
    assert.equal(impB.added.incidents, 1);
    assert.equal(impC.added.incidents, 1);
    const shareC = call("mutual-aid-share", m.chiefC, { sourceOrgId: m.orgC, targetOrgId: m.orgB, incidentId: m.incident.id });
    assert.equal(shareC.ok, true);
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true);
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: shareC.result.share.id, unitId: m.eng2.id }).ok, true);
    assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 1);
    assert.equal(board(m.chiefC, { orgId: m.orgC }).queue[0]?.assignedUnitIds.length, 1);
    const delBown = call("incident-delete", m.chiefB, { orgId: m.orgB, id: m.incident.id });
    assert.equal(delBown.ok, true);
    assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 1);
    assert.equal(board(m.chiefC, { orgId: m.orgC }).queue[0]?.assignedUnitIds.length, 1);
    assert.equal(call("incident-delete", m.chiefA, { orgId: m.orgA, id: m.incident.id }).ok, false);
    // Exits still work after the scoped delete.
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, true);
    assert.equal(call("incident-delete", m.chiefA, { orgId: m.orgA, id: m.incident.id }).ok, true);
    assert.equal(board(m.chiefC, { orgId: m.orgC }).queue[0]?.assignedUnitIds.length, 1);
  });
  it("own non-mutual stale pointers still clear on incident-delete", () => {
    seed("u1", [inc()], [unit({ status: "out_of_service", assignedIncidentId: "inc1" })]);
    assert.equal(call("incident-delete", ctx, { id: "inc1" }).ok, true);
    const raw = state().units.get("u1")[0];
    assert.equal(raw.assignedIncidentId, null);
    const b = board();
    assert.equal(b.counts.units, 1);
    assert.equal(b.invalidRecords.units, 0);
  });
});

describe("cure4 residue: quakes garbage-field row identity", () => {
  it("garbage magnitude/place row does not claim its id against a later fully-stated twin", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      features: [qfeat("x", { mag: "garbage", place: "" }), qfeat("x")],
      metadata: { generated: Date.now() },
    }) });
    const q = await call("quakes-list", ctx, { limit: 5 });
    assert.equal(q.result.count, 1);
    assert.equal(q.result.quakes[0].magnitude, 4.5);
    assert.equal(q.result.quakes[0].place, "Somewhere");
    assert.equal(q.result.invalidRows, 1);
    assert.equal(q.result.validRows, 1);
  });
  it("a garbage-field row with no stated twin still lists with null fields", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      features: [qfeat("x", { mag: "garbage", place: "" })],
      metadata: { generated: Date.now() },
    }) });
    const q = await call("quakes-list", ctx, { limit: 5 });
    assert.equal(q.result.count, 1);
    assert.equal(q.result.quakes[0].magnitude, null);
    assert.equal(q.result.invalidRows, 0);
  });
});
