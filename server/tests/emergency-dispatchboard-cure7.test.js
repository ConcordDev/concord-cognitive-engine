// Lens 29 cure7 pins (audit pass7): a share that is canonical
// recalled while reciprocated never flips to an active shadow/ghost
// duplicate when its reciprocation evidence is removed by a normal
// exit. Stand-down under a recalled canonical record, and recall
// against a recalled canonical record, settle every record carrying
// the share id (the way recall already does), so the duplicate can
// never list or commit afterwards in any ordering. The same
// settlement guards the other reciprocation-removal exits
// (unit-delete of the stranded unit, incident close/delete).
// Canonical-active exits are untouched: active-empty still outranks
// recalled-empty and the cure3 recommit/recall path stays intact.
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
const board = (c = ctx, p = {}) => call("dispatch-board", c, p).result;
const perms = (arr) => arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((r) => [x, ...r]));
const list = (chief, org) => call("mutual-aid-list", chief, { orgId: org }).result;
const listLen = (chief, org) => list(chief, org).sharedWithUs.length;
const rawStatuses = (id) => state().mutualAid.filter((r) => r.id === id).map((r) => r.status);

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
function addShadow(m, org, chief, name, status = "dispatched") {
  const u = call("unit-add", chief, { orgId: org, name, kind: "fire_engine" }).result.unit;
  const raw = state().units.get(`org:${org}`).find((x) => x.id === u.id);
  state().units.get(`org:${org}`).push({ ...raw, name: name + "Clone", status,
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
  const bA = board(m.chiefA, { orgId: m.orgA });
  assert.equal(bA.queue[0]?.assignedUnitIds.length, 0, label);
}

describe("cure7 P2-1 stand-down under recalled canonical settles duplicates", () => {
  it("stand-down available: shadow duplicate never resurrects, every ordering", () => {
    for (const order of perms(["dupC", "recalledB"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const { m, engC } = recalledVsShadow(order);
      const label = order.join(">");
      assert.equal(listLen(m.chiefC, m.orgC), 0, label);
      assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true, label);
      assertSettled(m, engC, label);
      assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.status, "open", label);
    }
  });
  it("stand-down out_of_service and clear (on_scene) settle a ghost duplicate", () => {
    for (const exit of ["out_of_service", "clear"]) {
      globalThis._concordSTATE = { dtus: new Map() };
      const m = mutualSetup();
      call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
      if (exit === "clear") state().units.get(`org:${m.orgB}`).find((u) => u.id === m.eng.id).status = "on_scene";
      const engC = call("unit-add", m.chiefC, { orgId: m.orgC, name: "EngineC", kind: "fire_engine" }).result.unit;
      const realB = state().mutualAid.find((r) => r.id === m.share.id);
      state().mutualAid = [
        { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: "g1" }, { unitId: "g2" }] },
        { ...realB, status: "recalled", recalledAt: nowIso(1000) },
      ];
      assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: exit }).ok, true, exit);
      assertSettled(m, engC, exit);
    }
  });
  it("two reciprocated units: first stand-down settles, second still exits", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng2.id });
    const engC = addShadow(m, m.orgC, m.chiefC, "EngineC");
    const realB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [
      { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] },
      { ...realB, status: "recalled", recalledAt: nowIso(1000) },
    ];
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assertSettled(m, engC, "first stand-down");
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng2.id, status: "available" }).ok, true);
    assertSettled(m, engC, "second stand-down");
  });
  it("fresh share after settlement commits and covers (exit never deadlocks)", () => {
    const { m, engC } = recalledVsShadow();
    call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" });
    const share2 = call("mutual-aid-share", m.chiefA, { sourceOrgId: m.orgA, targetOrgId: m.orgC, incidentId: m.incident.id });
    assert.equal(share2.ok, true);
    assert.equal(call("mutual-aid-commit-unit", m.chiefC, { shareId: share2.result.share.id, unitId: engC.id }).ok, true);
    assert.deepEqual(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds, [engC.id]);
  });
});

describe("cure7 P2-1 recall against recalled canonical settles duplicates", () => {
  it("recall-again refuses as recalled and settles the duplicate before stand-down", () => {
    const { m, engC } = recalledVsShadow();
    const recall = call("mutual-aid-recall", m.chiefA, { shareId: m.share.id });
    assert.equal(recall.ok, false);
    assert.match(JSON.stringify(recall), /already_recalled/i);
    assert.deepEqual(rawStatuses(m.share.id), ["recalled", "recalled"]);
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assertSettled(m, engC, "recall-again then stand-down");
  });
  it("recall-again by a non-member of the source settles nothing (guard)", () => {
    const { m } = recalledVsShadow();
    const recall = call("mutual-aid-recall", m.chiefC, { shareId: m.share.id });
    assert.equal(recall.ok, false);
    assert.deepEqual(rawStatuses(m.share.id), ["active", "recalled"]);
    assert.equal(listLen(m.chiefB, m.orgB), 1);
    assert.equal(listLen(m.chiefC, m.orgC), 0);
  });
});

describe("cure7 other reciprocation-removal exits settle duplicates", () => {
  it("unit-delete of the stranded reciprocated unit settles the duplicate", () => {
    const { m, engC } = recalledVsShadow();
    const del = call("unit-delete", m.chiefB, { orgId: m.orgB, id: m.eng.id });
    assert.equal(del.ok, true, JSON.stringify(del));
    assertSettled(m, engC, "unit-delete");
  });
  it("incident close under recalled canonical settles; stand-down after close exits", () => {
    const { m, engC } = recalledVsShadow();
    assert.equal(call("incident-status", m.chiefA, { orgId: m.orgA, id: m.incident.id, status: "resolved" }).ok, true);
    assert.deepEqual(rawStatuses(m.share.id), ["recalled", "recalled"]);
    assert.equal(listLen(m.chiefC, m.orgC), 0);
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    const commitC = call("mutual-aid-commit-unit", m.chiefC, { shareId: m.share.id, unitId: engC.id });
    assert.equal(commitC.ok, false);
    assert.match(JSON.stringify(commitC), /recall/i);
  });
  it("incident delete under recalled canonical settles the duplicate", () => {
    const { m, engC } = recalledVsShadow();
    assert.equal(call("incident-delete", m.chiefA, { orgId: m.orgA, id: m.incident.id }).ok, true);
    assert.deepEqual(rawStatuses(m.share.id), ["recalled", "recalled"]);
    assert.equal(listLen(m.chiefC, m.orgC), 0);
    const commitC = call("mutual-aid-commit-unit", m.chiefC, { shareId: m.share.id, unitId: engC.id });
    assert.equal(commitC.ok, false);
    assert.match(JSON.stringify(commitC), /recall/i);
  });
});

describe("cure7 ordering guards: canonical-active exits untouched", () => {
  it("active reciprocated + recalled duplicate: stand-down then recommit covers (cure3 path)", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const activeShare = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid.unshift({ ...activeShare, status: "recalled", recalledAt: nowIso(1000), committedUnits: [] });
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assert.equal(list(m.chiefB, m.orgB).sharedWithUs[0]?.status, "active");
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng2.id }).ok, true);
    assert.deepEqual(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds, [m.eng2.id]);
  });
  it("active-empty vs recalled-empty: commit, stand-down, recall all land (cure3 commit path)", () => {
    const m = mutualSetup();
    const active = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [{ ...active, status: "recalled", recalledAt: nowIso(1000), committedUnits: [] }, active];
    assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true);
    assert.equal(call("unit-status-advance", m.chiefB, { orgId: m.orgB, id: m.eng.id, status: "available" }).ok, true);
    assert.equal(call("mutual-aid-recall", m.chiefA, { shareId: m.share.id }).ok, true);
    assert.deepEqual(rawStatuses(m.share.id), ["recalled", "recalled"]);
  });
});
