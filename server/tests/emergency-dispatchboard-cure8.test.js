// Lens 29 cure8 pins (audit pass8): importing a twin of the
// stranded reciprocated unit into its own agency is an
// evidence-removal route like stand-down — the imported record
// lands ahead of the coherence-excluded stranded record and claims
// the unit identity, so the reciprocation holding a recalled share
// canonical disappears. Settlement at import: when a landing
// imported unit displaces the roster record reciprocating a
// recalled canonical share, every record carrying that share id
// settles to recalled, so an active shadow/ghost duplicate never
// lists or commits afterwards. Canonical-active imports never
// settle (cure3 recommit intact) and poison that reciprocates no
// recalled canonical share imports exactly as before (cure5).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerEmergencyServicesActions from "../domains/emergencyservices.js";
import { up as upWorldOrgs } from "../migrations/383_world_organizations.js";

const ACTIONS = new Map();
before(() => registerEmergencyServicesActions((d, n, f) => ACTIONS.set(n, f)));
const db = new Database(":memory:"); upWorldOrgs(db);
const U = (id) => ({ actor: { userId: id }, userId: id, db });
const call = (n, c, p = {}) => ACTIONS.get(n)(c, { id: null, data: p, meta: {} }, p);
const nowIso = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString();
const state = () => globalThis._concordSTATE.emergencyServicesLens;
const board = (c, p = {}) => call("dispatch-board", c, p).result;
const perms = (arr) => arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((r) => [x, ...r]));
const list = (chief, org) => call("mutual-aid-list", chief, { orgId: org }).result;
const listLen = (chief, org) => list(chief, org).sharedWithUs.length;
const rawStatuses = (id) => state().mutualAid.filter((r) => r.id === id).map((r) => r.status);
const imp = (chief, org, records) => call("dispatch-import", chief, { orgId: org, export: {
  kind: "concord-public-safety-dispatch-board", version: 1, records } });
const twinUnit = (id, extra = {}) => ({ id, name: "Engine1", kind: "fire_engine",
  status: "available", station: "", assignedIncidentId: null, ...extra });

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
function addShadow(m, org, chief, name) {
  const u = call("unit-add", chief, { orgId: org, name, kind: "fire_engine" }).result.unit;
  const raw = state().units.get(`org:${org}`).find((x) => x.id === u.id);
  state().units.get(`org:${org}`).push({ ...raw, name: name + "Clone", status: "dispatched",
    assignedIncidentId: m.incident.id, mutualAidShareId: m.share.id });
  return u;
}
// Recalled reciprocated record to B + active shadow duplicate to C.
function recalledVsShadow(order = ["dupC", "recalledB"]) {
  const m = mutualSetup();
  call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
  const engC = addShadow(m, m.orgC, m.chiefC, "EngineC");
  const realB = state().mutualAid.find((r) => r.id === m.share.id);
  const variants = {
    dupC: { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] },
    recalledB: { ...realB, status: "recalled", recalledAt: nowIso(1000) },
  };
  state().mutualAid = order.map((k) => variants[k]);
  return { m, engC };
}
function assertSettled(m, engC, label) {
  assert.deepEqual(rawStatuses(m.share.id), rawStatuses(m.share.id).map(() => "recalled"), label);
  assert.equal(listLen(m.chiefC, m.orgC), 0, label);
  assert.equal(listLen(m.chiefB, m.orgB), 1, label);
  assert.equal(list(m.chiefB, m.orgB).sharedWithUs[0]?.status, "recalled", label);
  const commitC = call("mutual-aid-commit-unit", m.chiefC, { shareId: m.share.id, unitId: engC.id });
  assert.equal(commitC.ok, false, label);
  assert.match(JSON.stringify(commitC), /recall/i, label);
  assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 0, label);
}

describe("cure8 P2-1 import twin of stranded unit settles duplicates", () => {
  it("available twin into own agency: no resurrection, every ordering", () => {
    for (const order of perms(["dupC", "recalledB"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const { m, engC } = recalledVsShadow(order);
      const label = order.join(">");
      assert.deepEqual([listLen(m.chiefB, m.orgB), listLen(m.chiefC, m.orgC)], [1, 0], label);
      const r = imp(m.chiefB, m.orgB, { incidents: [], events: [], units: [twinUnit(m.eng.id)] });
      assert.equal(r.ok, true, label);
      assert.equal(r.result.added.units, 1, label);
      assertSettled(m, engC, label);
      // The imported twin boards as the available unit it reports.
      const bB = board(m.chiefB, { orgId: m.orgB });
      assert.equal(bB.units.find((u) => u.id === m.eng.id)?.status, "available", label);
    }
  });
  it("dispatched incident+unit twin pair into own agency settles", () => {
    const { m, engC } = recalledVsShadow();
    const r = imp(m.chiefB, m.orgB, {
      incidents: [{ id: "inc_b_local", summary: "B local", kind: "fire", priority: 2, status: "dispatched",
        assignedUnitId: m.eng.id, createdAt: nowIso(60000), closedAt: null }],
      units: [twinUnit(m.eng.id, { status: "dispatched", assignedIncidentId: "inc_b_local" })],
      events: [],
    });
    assert.equal(r.result.added.incidents + r.result.added.units, 2);
    assertSettled(m, engC, "dispatched pair");
    const bB = board(m.chiefB, { orgId: m.orgB });
    assert.deepEqual(bB.queue.find((q) => q.id === "inc_b_local")?.assignedUnitIds, [m.eng.id]);
  });
  it("out_of_service twin and ghost duplicate settle the same way", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const engC = call("unit-add", m.chiefC, { orgId: m.orgC, name: "EngineC", kind: "fire_engine" }).result.unit;
    const realB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [
      { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: "g1" }, { unitId: "g2" }] },
      { ...realB, status: "recalled", recalledAt: nowIso(1000) },
    ];
    const r = imp(m.chiefB, m.orgB, { incidents: [], events: [],
      units: [twinUnit(m.eng.id, { status: "out_of_service" })] });
    assert.equal(r.result.added.units, 1);
    assertSettled(m, engC, "oos twin vs ghost dup");
  });
  it("two reciprocated units: twin of one settles, the other still exits", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng2.id });
    const engC = addShadow(m, m.orgC, m.chiefC, "EngineC");
    const realB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [
      { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] },
      { ...realB, status: "recalled", recalledAt: nowIso(1000) },
    ];
    imp(m.chiefB, m.orgB, { incidents: [], events: [], units: [twinUnit(m.eng.id)] });
    assertSettled(m, engC, "twin of first");
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng2.id, status: "available" }).ok, true);
    assertSettled(m, engC, "second stand-down");
  });
  it("settled stays settled: reimport dedupes, twin delete, fresh share covers", () => {
    const { m, engC } = recalledVsShadow();
    imp(m.chiefB, m.orgB, { incidents: [], events: [], units: [twinUnit(m.eng.id)] });
    assertSettled(m, engC, "import");
    const again = imp(m.chiefB, m.orgB, { incidents: [], events: [], units: [twinUnit(m.eng.id)] });
    assert.equal(again.result.added.units, 0);
    assert.equal(again.result.skipped.units, 1);
    assertSettled(m, engC, "reimport");
    assert.equal(call("unit-delete", m.chiefB, { orgId: m.orgB, id: m.eng.id }).ok, true);
    assert.deepEqual(rawStatuses(m.share.id), ["recalled", "recalled"]);
    assert.equal(listLen(m.chiefC, m.orgC), 0);
    const share2 = call("mutual-aid-share", m.chiefA, { sourceOrgId: m.orgA, targetOrgId: m.orgC, incidentId: m.incident.id });
    assert.equal(share2.ok, true);
    assert.equal(call("mutual-aid-commit-unit", m.chiefC, { shareId: share2.result.share.id, unitId: engC.id }).ok, true);
    assert.deepEqual(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds, [engC.id]);
  });
});

describe("cure8 guards: no settlement without displacement of a recalled canonical", () => {
  it("canonical-active import twin never settles, recommit covers (cure3)", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const active = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid.unshift({ ...active, status: "recalled", recalledAt: nowIso(1000), committedUnits: [] });
    imp(m.chiefB, m.orgB, { incidents: [], events: [], units: [twinUnit(m.eng.id)] });
    assert.ok(rawStatuses(m.share.id).includes("active"));
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng2.id }).ok, true);
    assert.ok(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.includes(m.eng2.id));
  });
  it("invalid twin import lands nothing and settles nothing; stand-down still settles", () => {
    const { m, engC } = recalledVsShadow();
    const r = imp(m.chiefB, m.orgB, { incidents: [], events: [],
      units: [twinUnit(m.eng.id, { status: "dispatched", assignedIncidentId: "inc_missing" })] });
    assert.equal(r.result.added.units, 0);
    assert.deepEqual(rawStatuses(m.share.id), ["active", "recalled"]);
    assert.deepEqual([listLen(m.chiefB, m.orgB), listLen(m.chiefC, m.orgC)], [1, 0]);
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assertSettled(m, engC, "stand-down after refused import");
  });
  it("twin imported into a different agency displaces nothing and settles nothing", () => {
    const { m, engC } = recalledVsShadow();
    const r = imp(m.chiefC, m.orgC, { incidents: [], events: [], units: [twinUnit(m.eng.id)] });
    assert.equal(r.result.added.units, 1);
    assert.deepEqual(rawStatuses(m.share.id), ["active", "recalled"]);
    assert.deepEqual([listLen(m.chiefB, m.orgB), listLen(m.chiefC, m.orgC)], [1, 0]);
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assertSettled(m, engC, "stand-down after cross-agency import");
  });
  it("unrelated unit import into own agency settles nothing", () => {
    const { m } = recalledVsShadow();
    const r = imp(m.chiefB, m.orgB, { incidents: [], events: [], units: [twinUnit("unit_unrelated")] });
    assert.equal(r.result.added.units, 1);
    assert.deepEqual(rawStatuses(m.share.id), ["active", "recalled"]);
    assert.deepEqual([listLen(m.chiefB, m.orgB), listLen(m.chiefC, m.orgC)], [1, 0]);
  });
  it("cure5 poison-pair import boards what it reports added (no recalled canonical)", () => {
    const chief = U("chiefP");
    const orgP = call("agency-create", chief, { name: "Agency P", visibility: "open" }).result.organization.id;
    const inc = call("incident-create-geo", chief, { orgId: orgP, summary: "Poison", kind: "fire", priority: 1 }).result.incident;
    const unit = call("unit-add", chief, { orgId: orgP, name: "EngineP", kind: "fire_engine" }).result.unit;
    const rawInc = state().incidents.get(`org:${orgP}`).find((i) => i.id === inc.id);
    rawInc.status = "dispatched"; rawInc.assignedUnitId = unit.id;
    const rawUnit = state().units.get(`org:${orgP}`).find((u) => u.id === unit.id);
    rawUnit.status = "out_of_service"; rawUnit.assignedIncidentId = inc.id;
    const r = imp(chief, orgP, {
      incidents: [{ id: inc.id, summary: "ImportedDisp", kind: "fire", priority: 2, status: "dispatched",
        assignedUnitId: unit.id, createdAt: nowIso(60000), closedAt: null }],
      units: [twinUnit(unit.id, { name: "ImportedUnit", status: "dispatched", assignedIncidentId: inc.id })],
      events: [],
    });
    assert.equal(r.result.added.incidents, 1);
    assert.equal(r.result.added.units, 1);
    const b = board(chief, { orgId: orgP });
    assert.equal(b.queue[0]?.summary, "ImportedDisp");
    assert.deepEqual(b.queue[0]?.assignedUnitIds, [unit.id]);
  });
});
