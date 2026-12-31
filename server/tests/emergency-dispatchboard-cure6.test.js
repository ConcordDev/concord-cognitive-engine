// Lens 29 cure6 pins (audit pass6): canonical share scoring credits
// a reciprocated commitment regardless of the share record's own
// active/recalled status, so an active shadow/ghost duplicate never
// resurrects a recalled share over its reciprocated real record.
// Ordering contract: reciprocated count first, then active over
// recalled (active reciprocated outranks recalled — the cure3
// deadlock ordering; active-empty outranks recalled-empty, the
// cure3 commit path), then the shadow-claim penalty as a capped
// tiebreak that never flips the reciprocation or status ordering
// (101 poison clones cannot flip canonical resolution). The source
// incident pointing at the recalled share's committed unit boards
// open/unassigned instead of vanishing.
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
const listLen = (chief, org) => call("mutual-aid-list", chief, { orgId: org }).result.sharedWithUs.length;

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

describe("cure6 P2-1 reciprocation scored independent of share status", () => {
  for (const kind of ["shadow", "ghosts"]) {
    it(`active ${kind} duplicate does not resurrect over recalled reciprocated record, every ordering`, () => {
      for (const order of perms(["dupC", "recalledB"])) {
        globalThis._concordSTATE = { dtus: new Map() };
        const m = mutualSetup();
        call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
        const engC = addShadow(m, m.orgC, m.chiefC, "EngineC");
        const realB = state().mutualAid.find((r) => r.id === m.share.id);
        const variants = {
          dupC: { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C",
            committedUnits: kind === "shadow" ? [{ unitId: engC.id }] : [{ unitId: "g1" }, { unitId: "g2" }] },
          recalledB: { ...realB, status: "recalled", recalledAt: nowIso(1000) },
        };
        state().mutualAid = order.map((k) => variants[k]);
        const label = `${kind}/${order.join(">")}`;
        assert.equal(listLen(m.chiefC, m.orgC), 0, label);
        assert.equal(listLen(m.chiefB, m.orgB), 1, label);
        const commitB = call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng2.id });
        assert.equal(commitB.ok, false, label);
        assert.match(JSON.stringify(commitB), /recall/i, label);
        assert.equal(call("mutual-aid-commit-unit", m.chiefC, { shareId: m.share.id, unitId: engC.id }).ok, false, label);
        const bA = board(m.chiefA, { orgId: m.orgA });
        assert.equal(bA.queue.length, 1, label);
        assert.equal(bA.queue[0]?.summary, "Fire", label);
        assert.equal(bA.queue[0]?.status, "open", label);
        assert.equal(bA.queue[0]?.assignedUnitIds.length, 0, label);
        assert.equal(bA.invalidRecords.incidents, 0, label);
      }
    });
  }
  it("recalled reciprocated record claims the source identity over an open twin (boards open, twin excluded)", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    const engC = addShadow(m, m.orgC, m.chiefC, "EngineC");
    const realB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [
      { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] },
      { ...realB, status: "recalled", recalledAt: nowIso(1000) },
    ];
    const rawInc = state().incidents.get(`org:${m.orgA}`).find((i) => i.id === m.incident.id);
    state().incidents.get(`org:${m.orgA}`).push({ ...rawInc, summary: "OpenTwin", status: "open", assignedUnitId: null });
    const bA = board(m.chiefA, { orgId: m.orgA });
    assert.equal(bA.incidents[0]?.summary, "Fire");
    assert.equal(bA.queue[0]?.status, "open");
    assert.equal(bA.queue[0]?.assignedUnitIds.length, 0);
    assert.equal(bA.invalidRecords.incidents, 1);
  });
  it("two reciprocated units on a recalled record outrank one reciprocated active duplicate (count first)", () => {
    for (const order of perms(["activeC", "recalledB"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const m = mutualSetup();
      call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
      call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng2.id });
      const engC = call("unit-add", m.chiefC, { orgId: m.orgC, name: "EngineC", kind: "fire_engine" }).result.unit;
      const rawC = state().units.get(`org:${m.orgC}`).find((u) => u.id === engC.id);
      rawC.status = "dispatched"; rawC.assignedIncidentId = m.incident.id; rawC.mutualAidShareId = m.share.id;
      const realB = state().mutualAid.find((r) => r.id === m.share.id);
      const variants = {
        activeC: { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] },
        recalledB: { ...realB, status: "recalled", recalledAt: nowIso(1000) },
      };
      state().mutualAid = order.map((k) => variants[k]);
      assert.equal(listLen(m.chiefB, m.orgB), 1, order.join(">"));
      assert.equal(listLen(m.chiefC, m.orgC), 0, order.join(">"));
      assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 0, order.join(">"));
    }
  });
});

describe("cure6 ordering guards: active over recalled within a reciprocation class", () => {
  it("active reciprocated outranks recalled reciprocated duplicate, every ordering (cure3 deadlock ordering)", () => {
    for (const order of perms(["recalledC", "activeB"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const m = mutualSetup();
      call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
      const engC = call("unit-add", m.chiefC, { orgId: m.orgC, name: "EngineC", kind: "fire_engine" }).result.unit;
      const rawC = state().units.get(`org:${m.orgC}`).find((u) => u.id === engC.id);
      rawC.status = "dispatched"; rawC.assignedIncidentId = m.incident.id; rawC.mutualAidShareId = m.share.id;
      const realB = state().mutualAid.find((r) => r.id === m.share.id);
      const variants = {
        recalledC: { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", status: "recalled",
          recalledAt: nowIso(1000), committedUnits: [{ unitId: engC.id }] },
        activeB: realB,
      };
      state().mutualAid = order.map((k) => variants[k]);
      const bA = board(m.chiefA, { orgId: m.orgA });
      assert.deepEqual(bA.queue[0]?.assignedUnitIds, [m.eng.id], order.join(">"));
      assert.equal(listLen(m.chiefB, m.orgB), 1, order.join(">"));
      assert.equal(listLen(m.chiefC, m.orgC), 0, order.join(">"));
    }
  });
  it("active-empty outranks recalled-empty, every ordering (named contract; commit path stays open)", () => {
    for (const order of perms(["recalledDup", "activeReal"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const m = mutualSetup();
      const active = state().mutualAid.find((r) => r.id === m.share.id);
      const variants = {
        recalledDup: { ...active, status: "recalled", recalledAt: nowIso(1000), committedUnits: [] },
        activeReal: active,
      };
      state().mutualAid = order.map((k) => variants[k]);
      assert.equal(listLen(m.chiefB, m.orgB), 1, order.join(">"));
      assert.equal(call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id }).ok, true, order.join(">"));
      assert.equal(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds.length, 1, order.join(">"));
    }
  });
  it("shadow penalty still breaks ties within a class: active shadow dup loses to active-empty, recalled shadow dup to recalled-empty", () => {
    for (const order of perms(["shadowC", "realB"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const m = mutualSetup();
      const engC = addShadow(m, m.orgC, m.chiefC, "EngineC");
      const active = state().mutualAid.find((r) => r.id === m.share.id);
      const variants = {
        shadowC: { ...active, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [{ unitId: engC.id }] },
        realB: active,
      };
      state().mutualAid = order.map((k) => variants[k]);
      assert.equal(listLen(m.chiefB, m.orgB), 1, order.join(">"));
      assert.equal(listLen(m.chiefC, m.orgC), 0, order.join(">"));
    }
    for (const order of perms(["shadowC", "realB"])) {
      globalThis._concordSTATE = { dtus: new Map() };
      const m = mutualSetup();
      const engC = addShadow(m, m.orgC, m.chiefC, "EngineC");
      const active = state().mutualAid.find((r) => r.id === m.share.id);
      const variants = {
        shadowC: { ...active, targetOrgId: m.orgC, targetOrgName: "Agency C", status: "recalled",
          recalledAt: nowIso(1000), committedUnits: [{ unitId: engC.id }] },
        realB: { ...active, status: "recalled", recalledAt: nowIso(1000), committedUnits: [] },
      };
      state().mutualAid = order.map((k) => variants[k]);
      assert.equal(listLen(m.chiefB, m.orgB), 1, order.join(">"));
      assert.equal(listLen(m.chiefC, m.orgC), 0, order.join(">"));
    }
  });
});

describe("cure6 residue: shadow penalty capped, poison clones cannot flip canonical resolution", () => {
  it("101 uncommitted shadow clones on the real roster do not flip a reciprocated active share to an empty duplicate", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    for (let i = 0; i < 101; i++) addShadow(m, m.orgB, m.chiefB, "Bulk" + i);
    const realB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [{ ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [] }, realB];
    assert.equal(listLen(m.chiefB, m.orgB), 1);
    assert.equal(listLen(m.chiefC, m.orgC), 0);
    assert.deepEqual(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds, [m.eng.id]);
  });
  it("101 shadow clones do not flip a reciprocated recalled share to an active empty duplicate", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    for (let i = 0; i < 101; i++) addShadow(m, m.orgB, m.chiefB, "Bulk" + i);
    const realB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [
      { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", committedUnits: [] },
      { ...realB, status: "recalled", recalledAt: nowIso(1000) },
    ];
    assert.equal(listLen(m.chiefB, m.orgB), 1);
    assert.equal(listLen(m.chiefC, m.orgC), 0);
    const bA = board(m.chiefA, { orgId: m.orgA });
    assert.equal(bA.queue.length, 1);
    assert.equal(bA.queue[0]?.assignedUnitIds.length, 0);
  });
  it("101 shadow clones do not flip an active reciprocated share below a recalled reciprocated duplicate", () => {
    const m = mutualSetup();
    call("mutual-aid-commit-unit", m.chiefB, { shareId: m.share.id, unitId: m.eng.id });
    for (let i = 0; i < 101; i++) addShadow(m, m.orgB, m.chiefB, "Bulk" + i);
    const engC = call("unit-add", m.chiefC, { orgId: m.orgC, name: "EngineC", kind: "fire_engine" }).result.unit;
    const rawC = state().units.get(`org:${m.orgC}`).find((u) => u.id === engC.id);
    rawC.status = "dispatched"; rawC.assignedIncidentId = m.incident.id; rawC.mutualAidShareId = m.share.id;
    const realB = state().mutualAid.find((r) => r.id === m.share.id);
    state().mutualAid = [
      { ...realB, targetOrgId: m.orgC, targetOrgName: "Agency C", status: "recalled",
        recalledAt: nowIso(1000), committedUnits: [{ unitId: engC.id }] },
      realB,
    ];
    assert.equal(listLen(m.chiefB, m.orgB), 1);
    assert.deepEqual(board(m.chiefA, { orgId: m.orgA }).queue[0]?.assignedUnitIds, [m.eng.id]);
  });
});
