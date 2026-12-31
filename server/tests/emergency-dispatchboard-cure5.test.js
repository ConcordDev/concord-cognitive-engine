// Lens 29 cure5 pins (audit pass5): canonical share scoring reads
// only the target roster's first-coherent unit record per identity
// (identity-blocked shadow clones score nothing, one score per unit
// identity); incident identity is claimed only through coherent
// records (pointer/potential coverage only from units that board,
// are identity-blocked by a coherent twin, or stand down — a
// dispatched incident pointing only at an incoherent-only unit
// loses to its valid twin, and import against a coherence-excluded
// poison pair boards the imported record it reports added).
// Residue: quakes-list complementary partial rows (mag-only /
// place-only) for one event id merge their stated fields.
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
const perms = (arr) => arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((r) => [x, ...r]));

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
function shadowClone(m, clones = 1) {
  const engC = call("unit-add", m.chiefC, { orgId: m.orgC, name: "EngineC", kind: "fire_engine" }).result.unit;
  const rawC = state().units.get(`org:${m.orgC}`).find((u) => u.id === engC.id);
  for (let i = 0; i < clones; i++) {
    state().units.get(`org:${m.orgC}`).push({ ...rawC, name: `CloneC${i}`, status: i ? "on_scene" : "dispatched",
      assignedIncidentId: m.incident.id, mutualAidShareId: m.share.id });
  }
  return engC;
}

describe("cure5 P2-1 canonical share scoring: first-coherent roster records only", () => {
  it("shadow-clone reciprocation does not outrank the first real target share", () => {
    const m = mutualSetup();
    const engC = shadowClone(m);
    const active = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [active, { ...active, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] }];
    assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs.length, 1);
    assert.equal(call("mutual-aid-list", m.chiefC, { orgId: m.orgC }).result.sharedWithUs.length, 0);
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true);
    assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 1);
  });
  it("two shadow clones do not outrank one real reciprocated commitment; coverage stands", () => {
    const m = mutualSetup();
    const engC = shadowClone(m, 2);
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const committedB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [committedB, { ...committedB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] }];
    const bA = board(m.chiefA, { orgId: m.orgA });
    assert.deepEqual(bA.queue[0]?.assignedUnitIds, [m.eng.id]);
    assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs.length, 1);
  });
  it("one unit identity scores at most once (two clones listed first vs two real units)", () => {
    const m = mutualSetup();
    const engC = call("unit-add", m.chiefC, { orgId: m.orgC, name: "EngineC", kind: "fire_engine" }).result.unit;
    const rawC = state().units.get(`org:${m.orgC}`).find((u) => u.id === engC.id);
    // No available twin on C: first clone is first-coherent (one
    // real score), second clone is identity-blocked (no second).
    state().units.get(`org:${m.orgC}`).splice(0, 1,
      { ...rawC, name: "CloneC1", status: "dispatched", assignedIncidentId: m.incident.id, mutualAidShareId: m.share.id },
      { ...rawC, name: "CloneC2", status: "on_scene", assignedIncidentId: m.incident.id, mutualAidShareId: m.share.id });
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng2.id });
    const committedB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [{ ...committedB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] }, committedB];
    assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs.length, 1);
    assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 2);
  });
  it("recalled-shadow / active-empty / active-ghosts permutations: real target canonical in every ordering", () => {
    for (const order of perms(["recalledShadow", "activeEmpty", "activeGhosts"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const m = mutualSetup();
      const engC = shadowClone(m);
      const active = state().mutualAid.find((r) => r.id === m.share.id);
      const variants = {
        recalledShadow: { ...active, targetOrgId: m.orgC, targetOrgName: "Agency C", status: "recalled", recalledAt: nowIso(1000), committedUnits: [{ unitId: engC.id }] },
        activeEmpty: active,
        activeGhosts: { ...active, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: "g1" }, { unitId: "g2" }, { unitId: "g3" }] },
      };
      state().mutualAid = order.map((k) => variants[k]);
      assert.equal(call("mutual-aid-list", m.chiefB, { orgId: m.orgB }).result.sharedWithUs.length, 1, order.join(">"));
      assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true, order.join(">"));
    }
  });
});

describe("cure5 P2-2 incident identity only through coherent records", () => {
  for (const [label, u] of [
    ["dispatched-to-missing", unit({ status: "dispatched", assignedIncidentId: "missing" })],
    ["out-of-service still pointing", unit({ status: "out_of_service", assignedIncidentId: "inc1" })],
    ["mutual-pointer in personal scope", unit({ status: "dispatched", assignedIncidentId: "inc1", mutualAidShareId: "shareX" })],
  ]) {
    it(`dispatched incident pointer to incoherent-only unit (${label}) loses to the open twin`, () => {
      seed("u1", [inc({ summary: "PtrIncoherent", status: "dispatched", assignedUnitId: "unit1" }), inc({ summary: "OpenTwin" })], [u]);
      const b = board();
      assert.equal(b.counts.incidents, 1);
      assert.equal(b.incidents[0]?.summary, "OpenTwin");
      assert.equal(b.counts.units, 0);
      assert.equal(b.invalidRecords.incidents, 1);
      assert.equal(b.invalidRecords.units, 1);
    });
  }
  it("ghost pointer with a real covering unit still loses to the open twin (record-level coherence)", () => {
    seed("u1",
      [inc({ summary: "Ghost", status: "dispatched", assignedUnitId: "ghost" }), inc({ summary: "OpenTwin" })],
      [unit({ status: "dispatched", assignedIncidentId: "inc1" })]);
    const b = board();
    assert.equal(b.incidents[0]?.summary, "OpenTwin");
    assert.equal(b.queue[0]?.assignedUnitIds.length, 1);
    assert.equal(b.invalidRecords.incidents, 1);
  });
  it("import dispatched pair against coherence-excluded poison pair boards the imported record", () => {
    seed("u1", [inc({ status: "dispatched", assignedUnitId: "ghost" })],
      [unit({ status: "dispatched", assignedIncidentId: "missing" })]);
    const imp = call("dispatch-import", ctx, payload({
      incidents: [inc({ summary: "ImportedDisp", status: "dispatched", assignedUnitId: "unit1" })],
      units: [unit({ name: "ImportedUnit", status: "dispatched", assignedIncidentId: "inc1" })], events: [] })).result;
    assert.equal(imp.added.incidents, 1);
    assert.equal(imp.added.units, 1);
    const b = board();
    assert.equal(b.queue[0]?.summary, "ImportedDisp");
    assert.equal(b.queue[0]?.assignedUnitIds.length, 1);
    assert.equal(b.invalidRecords.incidents, 1);
    assert.equal(b.invalidRecords.units, 1);
  });
  it("mutual pointer to an incoherent-only target unit does not claim the source identity", () => {
    const m = mutualSetup();
    const active = state().mutualAid.find((r) => r.id === m.share.id);
    active.committedUnits = [{ unitId: m.eng.id }];
    const rosterB = state().units.get(`org:${m.orgB}`);
    const rawEng = rosterB.find((u) => u.id === m.eng.id);
    rosterB.splice(rosterB.indexOf(rawEng), 1,
      { ...rawEng, status: "dispatched", assignedIncidentId: "missing", mutualAidShareId: m.share.id });
    const rawInc = state().incidents.get(`org:${m.orgA}`).find((i) => i.id === m.incident.id);
    rawInc.status = "dispatched"; rawInc.assignedUnitId = m.eng.id;
    state().incidents.get(`org:${m.orgA}`).push({ ...rawInc, summary: "OpenTwin", status: "open", assignedUnitId: null });
    const bA = board(m.chiefA, { orgId: m.orgA });
    assert.equal(bA.counts.incidents, 1);
    assert.equal(bA.incidents[0]?.summary, "OpenTwin");
    assert.equal(bA.queue[0]?.assignedUnitIds.length, 0);
  });
  it("guards: stood-down pointer and identity-blocked clone still board the incident open", () => {
    seed("u1", [inc({ summary: "Stood", status: "dispatched", assignedUnitId: "unit1" }), inc({ summary: "OpenTwin" })], [unit()]);
    let b = board();
    assert.equal(b.incidents[0]?.summary, "Stood");
    assert.equal(b.queue[0]?.status, "open");
    assert.equal(b.queue[0]?.assignedUnitIds.length, 0);
    globalThis._concordSTATE = { dtus: new Map() };
    seed("u1", [inc({ summary: "Disp", status: "dispatched", assignedUnitId: "unit1" }), inc({ summary: "OpenTwin" })],
      [unit({ name: "Avail" }), unit({ name: "Clone", status: "dispatched", assignedIncidentId: "inc1" })]);
    b = board();
    assert.equal(b.incidents[0]?.summary, "Disp");
    assert.equal(b.queue[0]?.status, "open");
    assert.equal(b.queue[0]?.assignedUnitIds.length, 0);
    assert.equal(b.units[0]?.name, "Avail");
  });
});

describe("cure5 residue: quakes complementary partials", () => {
  it("mag-only and place-only rows for one id merge stated fields in either order", async () => {
    for (const features of [
      [qfeat("x", { place: "" }), qfeat("x", { mag: "garbage" })],
      [qfeat("x", { mag: "garbage" }), qfeat("x", { place: "" })],
    ]) {
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ features, metadata: { generated: Date.now() } }) });
      const q = await call("quakes-list", ctx, { limit: 5 });
      assert.equal(q.result.count, 1);
      assert.equal(q.result.quakes[0].magnitude, 4.5);
      assert.equal(q.result.quakes[0].place, "Somewhere");
      assert.equal(q.result.invalidRows, 1);
      assert.equal(q.result.validRows, 1);
    }
  });
});
