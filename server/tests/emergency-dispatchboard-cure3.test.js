// Lens 29 cure3 pins (audit pass3): duplicate identity must not
// resurrect on delete and event uniqueness runs after timing
// coherence; USGS quakes-list/feed filter before limiting so invalid
// head rows never hide valid rows; duplicate share records resolve
// to one canonical record across projection/commit/recall/close/
// agency-delete with a working exit; mutual-aid provenance, the
// incident-delete share guard and the share duplicate check are
// scoped by source agency so a same-id incident in another scope is
// a different record. Residue: dispatchOptimize kind fields, padded
// names, duplicate descriptions; import identity claims only after
// coherence, and dedupe is against coherent existing records.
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

describe("cure3 P2-1 duplicate identity delete + event coherence order", () => {
  it("deleting a duplicated unit id removes every record carrying it", () => {
    seed("u1", [inc({ status: "dispatched", assignedUnitId: "unit1" })],
      [unit(), unit({ name: "Clone", status: "dispatched", assignedIncidentId: "inc1" })]);
    assert.equal(call("unit-delete", ctx, { id: "unit1" }).ok, true);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.units, 0);
    assert.equal(b.queue[0].assignedUnitIds.length, 0);
    assert.equal(b.counts.unassignedOpen, 1);
  });
  it("deleting a duplicated incident id removes every record carrying it", () => {
    seed("u1", [inc(), inc({ summary: "Clone", priority: 5 })], [],
      [{ id: "e1", incidentId: "inc1", kind: "created", detail: "x", at: nowIso(600000) }]);
    assert.equal(call("incident-delete", ctx, { id: "inc1" }).ok, true);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.incidents, 0);
    assert.equal(b.recentEvents.length, 0);
  });
  it("delete guards still refuse a coherently assigned unit / covered incident, duplicates intact", () => {
    seed("u1", [inc({ status: "dispatched", assignedUnitId: "unit1" }), inc({ summary: "Clone" })],
      [unit({ status: "dispatched", assignedIncidentId: "inc1" }), unit({ name: "Clone" })]);
    assert.equal(call("unit-delete", ctx, { id: "unit1" }).ok, false);
    assert.equal(call("incident-delete", ctx, { id: "inc1" }).ok, false);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.units, 1);
    assert.equal(b.counts.incidents, 1);
    assert.equal(b.invalidRecords.units, 1);
    assert.equal(b.invalidRecords.incidents, 1);
  });
  it("duplicate event: coherence runs before uniqueness, valid twin boards", () => {
    seed("u1", [inc({ status: "resolved", closedAt: nowIso(60000) })], [],
      [{ id: "e1", incidentId: "inc1", kind: "alert", detail: "post-close", at: nowIso(10000) },
       { id: "e1", incidentId: "inc1", kind: "created", detail: "real", at: nowIso(600000) },
       { id: "e2", incidentId: "inc1", kind: "created", detail: "pre-creation", at: nowIso(600001) },
       { id: "e2", incidentId: "inc1", kind: "unit_status", detail: "also real", at: nowIso(300000) }]);
    const b = call("dispatch-board").result;
    assert.deepEqual(b.recentEvents.map((e) => e.detail).sort(), ["also real", "real"]);
    assert.equal(b.invalidRecords.events, 2);
  });
});

describe("cure3 P2-2 USGS filter-then-limit", () => {
  it("quakes-list invalid head rows never hide a fresh row beyond the limit", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      features: [qfeat("stale1", { time: Date.now() - 90000000 }), qfeat("stale2", { time: Date.now() - 90000000 }),
        qfeat("fresh", { time: Date.now() - 1000 }), qfeat("fresh2", { time: Date.now() - 2000 })],
      metadata: { generated: Date.now() },
    }) });
    const q = await call("quakes-list", ctx, { limit: 2 });
    assert.deepEqual(q.result.quakes.map((x) => x.id), ["fresh", "fresh2"]);
    assert.equal(q.result.invalidRows, 2);
    assert.equal(q.result.totalInFeed, 4);
    assert.equal(q.result.scannedRows, 4);
    assert.equal(q.result.validRows, 2);
  });
  it("quakes-list stale row does not claim the identity of a fresh same-id row", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      features: [qfeat("x", { time: Date.now() - 90000000 }), qfeat(" x ", { time: Date.now() - 1000 })],
      metadata: { generated: Date.now() },
    }) });
    const q = await call("quakes-list", ctx, { limit: 5 });
    assert.deepEqual(q.result.quakes.map((x) => x.id), ["x"]);
    assert.equal(q.result.invalidRows, 1);
  });
  it("feed invalid head rows never hide a valid row beyond the limit", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({
      features: [qfeat("bad1", { mag: null }), qfeat("bad2", { place: "" }), qfeat("good", {})],
    }) });
    const creates = [];
    const feedCtx = { ...U("u1"), macro: { run: async (d, n, p) => { creates.push(p.meta.quakeId); return { ok: true, dtu: { id: "d" + creates.length } }; } } };
    const fd = await call("feed", feedCtx, { limit: 2 });
    assert.equal(fd.result.ingested, 1);
    assert.deepEqual(creates, ["good"]);
    assert.equal(fd.result.skippedInvalid, 2);
    assert.equal(fd.result.scannedRows, 3);
  });
});

describe("cure3 P2-3 duplicate share canonical record, no deadlock", () => {
  it("recalled-first/active-second with committed unit: boards, close refused, stand-down + recall + agency-delete exit", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const activeShare = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid.unshift({ ...activeShare, status: "recalled", recalledAt: nowIso(1000), committedUnits: [] });
    const bA = call("dispatch-board", m.chiefA, { orgId: m.orgA }).result;
    assert.equal(bA.queue.length, 1);
    assert.equal(bA.counts.unassignedOpen, 0);
    assert.equal(call("incident-status", m.chiefA, { orgId: m.orgA, id: m.incident.id, status: "resolved" }).ok, false);
    const listB = call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result;
    assert.equal(listB.sharedWithUs.length, 1);
    assert.equal(listB.sharedWithUs[0].status, "active");
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, true);
    assert.equal(call("agency-delete", m.chiefB, { orgId: m.orgB }).ok, true);
  });
  it("recalled-first/active-second without a commit: commit still works under the canonical active record", () => {
    const m = mutualSetup();
    const activeShare = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid.unshift({ ...activeShare, status: "recalled", recalledAt: nowIso(1000), committedUnits: [] });
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true);
    const bA = call("dispatch-board", m.chiefA, { orgId: m.orgA }).result;
    assert.equal(bA.counts.unassignedOpen, 0);
    call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" });
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, true);
    // Recall settles every record carrying the id: a fresh share is possible.
    assert.equal(call("mutual-aid-share", m.chiefA, { sourceOrgId: m.orgA, targetOrgId: m.orgB, incidentId: m.incident.id }).ok, true);
  });
  it("duplicate active shares to different targets: the reciprocated record is canonical", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const activeShare = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid.unshift({ ...activeShare, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [] });
    assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs.length, 1);
    assert.equal(call("mutual-aid-list", m.chiefC, { orgId: m.orgC }).result.sharedWithUs.length, 0);
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, false);
    call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" });
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, true);
    assert.equal(call("agency-delete", m.chiefC, { orgId: m.orgC }).ok, true);
  });
  it("stranded mutual unit under a recalled share can stand down (exit), then agency-delete", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    state().mutualAid.find((r) => r.id === m.share.id).status = "recalled";
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assert.equal(call("agency-delete", m.chiefB, { orgId: m.orgB }).ok, true);
  });
  it("shadowed duplicate mutual unit: stand-down exit reaches the committed clone, recall unblocks", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    state().units.get(`org:${m.orgB}`).unshift({ ...m.eng, name: "Engine1", status: "available", assignedIncidentId: null });
    delete state().units.get(`org:${m.orgB}`)[0].mutualAidShareId;
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, false);
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, true);
  });
});

describe("cure3 P2-4 cross-scope incident-id collision", () => {
  it("mutual commit provenance, delete guard and share duplicate check are source-scoped", () => {
    const m = mutualSetup();
    const impB = call("dispatch-import", m.chiefB, { orgId: m.orgB, ...payload({ incidents: [inc({ id: m.incident.id, summary: "B own unrelated" })], units: [], events: [] }) }).result;
    assert.equal(impB.added.incidents, 1);
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const tlB = call("incident-timeline", m.chiefB, { orgId: m.orgB, incidentId: m.incident.id }).result;
    assert.equal(tlB.events.some((e) => e.kind === "mutual_aid_unit_committed"), false);
    const bB = call("dispatch-board", m.chiefB, { orgId: m.orgB }).result;
    assert.equal(bB.invalidRecords.events, 0);
    const tlA = call("incident-timeline", m.chiefA, { orgId: m.orgA, incidentId: m.incident.id }).result;
    assert.equal(tlA.events.some((e) => e.kind === "mutual_aid_unit_committed"), true);
    assert.equal(call("incident-delete", m.chiefB, { orgId: m.orgB, id: m.incident.id }).ok, true);
    call("dispatch-import", m.chiefC, { orgId: m.orgC, ...payload({ incidents: [inc({ id: m.incident.id, summary: "C own" })], units: [], events: [] }) });
    assert.equal(call("mutual-aid-share", m.chiefC, { sourceOrgId: m.orgC, targetOrgId: m.orgB, incidentId: m.incident.id }).ok, true);
  });
  it("mutual stand-down event lands on the source timeline only, not the target's same-id incident", () => {
    const m = mutualSetup();
    call("dispatch-import", m.chiefB, { orgId: m.orgB, ...payload({ incidents: [inc({ id: m.incident.id, summary: "B own unrelated" })], units: [], events: [] }) });
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "en_route" });
    call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" });
    const tlB = call("incident-timeline", m.chiefB, { orgId: m.orgB, incidentId: m.incident.id }).result;
    assert.equal(tlB.events.length, 0);
    const tlA = call("incident-timeline", m.chiefA, { orgId: m.orgA, incidentId: m.incident.id }).result;
    assert.ok(tlA.events.length >= 2);
  });
});

describe("cure3 residue adjudications", () => {
  it("dispatchOptimize kind fields: kind-match preferred, mismatch named, names trimmed, duplicate descriptions indexed", () => {
    const opt = call("dispatchOptimize", ctx, {}, art({
      units: [{ name: " Amb1 ", kind: "ambulance", status: "available", distanceKm: 1 },
              { name: "Eng1", kind: "fire_engine", status: "available", distanceKm: 5 }],
      incidents: [{ description: "same", kind: "fire", priority: 1 }, { description: "same", kind: "fire", priority: 2 }],
    })).result;
    assert.equal(opt.assignments[0].assignedUnit, "Eng1");
    assert.equal(opt.assignments[0].kindMatch, true);
    assert.equal(opt.assignments[1].assignedUnit, "Amb1");
    assert.equal(opt.assignments[1].kindMatch, false);
    assert.deepEqual(opt.assignments.map((a) => a.incidentIndex), [0, 1]);
    assert.match(opt.basis, /kind/i);
  });
  it("import duplicate id: first valid-but-nonreciprocal does not claim the identity", () => {
    const imp = call("dispatch-import", ctx, payload({
      incidents: [inc({ id: "inc9", status: "dispatched", assignedUnitId: "ghost" }), inc({ id: "inc9" })], units: [], events: [],
    })).result;
    assert.equal(imp.added.incidents, 1);
    assert.equal(imp.invalid.incidents, 1);
    assert.equal(call("dispatch-board").result.counts.incidents, 1);
  });
  it("import duplicate unit id: first active-nonreciprocal does not claim the identity", () => {
    const imp = call("dispatch-import", ctx, payload({
      incidents: [], units: [unit({ status: "dispatched", assignedIncidentId: "ghost" }), unit()], events: [],
    })).result;
    assert.equal(imp.added.units, 1);
    assert.equal(imp.invalid.units, 1);
    assert.equal(call("dispatch-board").result.counts.units, 1);
  });
  it("import valid record colliding with an existing invalid poison id imports and boards", () => {
    seed("u1", [inc({ status: "resolved", closedAt: null })], []);
    const imp = call("dispatch-import", ctx, payload({ incidents: [inc()], units: [], events: [] })).result;
    assert.equal(imp.added.incidents, 1);
    assert.equal(imp.skipped.incidents, 0);
    const b = call("dispatch-board").result;
    assert.equal(b.counts.incidents, 1);
    assert.equal(b.invalidRecords.incidents, 1);
  });
  it("import still dedupes against a coherent existing record (never overwrites)", () => {
    seed("u1", [inc()], []);
    const imp = call("dispatch-import", ctx, payload({ incidents: [inc({ summary: "Other" })], units: [], events: [] })).result;
    assert.equal(imp.added.incidents, 0);
    assert.equal(imp.skipped.incidents, 1);
    assert.equal(call("dispatch-board").result.incidents[0].summary, "S");
  });
  it("import duplicate event id: first post-close does not claim the identity", () => {
    const imp = call("dispatch-import", ctx, payload({
      incidents: [inc({ status: "resolved", closedAt: nowIso(60000) })], units: [],
      events: [{ id: "e1", incidentId: "inc1", kind: "alert", detail: "post-close", at: nowIso(10000) },
               { id: "e1", incidentId: "inc1", kind: "created", detail: "real", at: nowIso(600000) }],
    })).result;
    assert.equal(imp.added.events, 1);
    assert.equal(imp.invalid.events, 1);
  });
});
