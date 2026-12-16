// ES-F1 + ES-F2 (Pair 3 Draw 6, Review 5, 2026-12-03).
//
// ES-F1 — an incident stayed "dispatched" after its only unit stood
// down: unit-status-advance unassigned the unit but never moved the
// incident, so its state did not follow the stand-down. The incident
// now returns to "open" when its last committed unit stands down
// (available or out_of_service), and its assignee pointer follows a
// remaining committed unit when one exists.
//
// ES-F2 — nearest-unit was type-blind: a medical incident's RECOMMEND
// named the nearest fire_engine because ranking was pure distance,
// and the readiness warning named roster kinds ("No available unit
// of type: fire_engine" after that engine was dispatched) instead of
// the incident's requirement. Ranking is now kind-fit first, distance
// second; wanted-but-unpositioned units are named; coverage gaps are
// computed from live incident demand.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEmergencyServicesActions from "../domains/emergencyservices.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
async function run(action, params, ctx) {
  const fn = ACTIONS.get(`emergency-services.${action}`);
  if (!fn) throw new Error(`emergency-services.${action} not registered`);
  return fn(ctx, {}, params || {});
}

before(() => { registerEmergencyServicesActions(register); });
beforeEach(() => { globalThis._concordSTATE = { emergencyServicesLens: {} }; });

const ctxA = { actor: { userId: "dispatcher_a" }, userId: "dispatcher_a" };

async function addUnit(name, kind, lat, lng) {
  const add = await run("unit-add", { name, kind, station: "ST-1" }, ctxA);
  const unit = add.result.unit;
  if (lat != null) await run("unit-update", { id: unit.id, lat, lng }, ctxA);
  return unit;
}
async function addIncident(summary, kind, lat, lng) {
  const r = await run("incident-create-geo", { summary, kind, priority: 2, lat, lng }, ctxA);
  return r.result.incident;
}
async function getIncident(id) {
  const list = await run("incident-list", {}, ctxA);
  return list.result.incidents.find((i) => i.id === id);
}

describe("ES-F1 — the incident follows the stand-down", () => {
  it("sole unit stands down to available: incident returns to open, assignee cleared", async () => {
    const unit = await addUnit("Engine 1", "fire_engine", 40.0, -73.0);
    const inc = await addIncident("Kitchen fire", "fire", 40.01, -73.0);
    const d = await run("dispatch-unit", { incidentId: inc.id, unitId: unit.id }, ctxA);
    assert.equal(d.ok, true, JSON.stringify(d));
    assert.equal((await getIncident(inc.id)).status, "dispatched");
    const adv = await run("unit-status-advance", { id: unit.id, status: "available" }, ctxA);
    assert.equal(adv.ok, true, JSON.stringify(adv));
    assert.equal(adv.result.unit.assignedIncidentId, null);
    const after = await getIncident(inc.id);
    assert.equal(after.status, "open");
    assert.equal(after.assignedUnitId, null);
  });

  it("sole unit goes out of service: incident returns to open", async () => {
    const unit = await addUnit("Engine 2", "fire_engine", 40.0, -73.0);
    const inc = await addIncident("Warehouse fire", "fire", 40.01, -73.0);
    await run("dispatch-unit", { incidentId: inc.id, unitId: unit.id }, ctxA);
    const adv = await run("unit-status-advance", { id: unit.id, status: "out_of_service" }, ctxA);
    assert.equal(adv.ok, true, JSON.stringify(adv));
    assert.equal((await getIncident(inc.id)).status, "open");
  });

  it("one of two committed units stands down: incident stays dispatched, assignee follows the other", async () => {
    const a = await addUnit("Engine 3", "fire_engine", 40.0, -73.0);
    const b = await addUnit("Ladder 1", "ladder", 40.0, -73.0);
    const inc = await addIncident("High-rise fire", "fire", 40.01, -73.0);
    await run("dispatch-unit", { incidentId: inc.id, unitId: a.id }, ctxA);
    await run("dispatch-unit", { incidentId: inc.id, unitId: b.id }, ctxA);
    await run("unit-status-advance", { id: b.id, status: "available" }, ctxA);
    const after = await getIncident(inc.id);
    assert.equal(after.status, "dispatched");
    assert.equal(after.assignedUnitId, a.id);
  });

  it("the clear path still resolves the incident (guard)", async () => {
    const unit = await addUnit("Medic 1", "ambulance", 40.0, -73.0);
    const inc = await addIncident("Chest pain", "medical", 40.01, -73.0);
    await run("dispatch-unit", { incidentId: inc.id, unitId: unit.id }, ctxA);
    await run("unit-status-advance", { id: unit.id, status: "en_route" }, ctxA);
    await run("unit-status-advance", { id: unit.id, status: "on_scene" }, ctxA);
    const clr = await run("unit-status-advance", { id: unit.id, status: "clear" }, ctxA);
    assert.equal(clr.ok, true, JSON.stringify(clr));
    assert.equal((await getIncident(inc.id)).status, "resolved");
  });
});

describe("ES-F2 — nearest-unit is kind-aware", () => {
  it("a medical incident recommends the nearest ambulance, not the nearer fire_engine", async () => {
    await addUnit("Engine Close", "fire_engine", 40.005, -73.0); // ~0.5 km
    const amb = await addUnit("Medic Far", "ambulance", 40.05, -73.0); // ~5.5 km
    const inc = await addIncident("Cardiac arrest", "medical", 40.0, -73.0);
    const r = await run("nearest-unit", { incidentId: inc.id }, ctxA);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.recommended.id, amb.id);
    assert.equal(r.result.recommended.kindMatch, true);
    assert.equal(r.result.ranked[1].kind, "fire_engine");
    assert.equal(r.result.ranked[1].kindMatch, false);
    assert.deepEqual(r.result.wantedKinds, ["ambulance"]);
  });

  it("a wanted unit with no map position is named, not silently passed over", async () => {
    await addUnit("Engine Plotted", "fire_engine", 40.005, -73.0);
    const amb = await addUnit("Medic Unplotted", "ambulance", null, null);
    const inc = await addIncident("Stroke symptoms", "medical", 40.0, -73.0);
    const r = await run("nearest-unit", { incidentId: inc.id }, ctxA);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.result.wantedKinds, ["ambulance"]);
    assert.deepEqual(r.result.wantedUnpositioned.map((u) => u.id), [amb.id]);
    // Ranking half (re-walk): with no positioned ambulance, there is
    // no recommendation — the positioned fire_engine stays listed
    // as a nearest-of-any-type candidate, kindMatch false, but it
    // must not lead as the recommended unit for a medical incident.
    assert.equal(r.result.recommended, null);
    assert.equal(r.result.ranked[0].kind, "fire_engine");
    assert.equal(r.result.ranked[0].kindMatch, false);
  });

  it("within the wanted kinds, distance still decides (guard)", async () => {
    const near = await addUnit("Engine Near", "fire_engine", 40.005, -73.0);
    await addUnit("Ladder Far", "ladder", 40.05, -73.0);
    const inc = await addIncident("House fire", "fire", 40.0, -73.0);
    const r = await run("nearest-unit", { incidentId: inc.id }, ctxA);
    assert.equal(r.result.recommended.id, near.id);
    assert.equal(r.result.recommended.kindMatch, true);
  });
});

describe("ES-F2 — coverage gaps name the requirement, not the roster", () => {
  it("dispatching the only fire_engine to a medical incident raises no fire_engine gap", async () => {
    const engine = await addUnit("Engine 1", "fire_engine", 40.0, -73.0);
    await addUnit("Medic 1", "ambulance", null, null);
    const inc = await addIncident("Fall injury", "medical", 40.01, -73.0);
    await run("dispatch-unit", { incidentId: inc.id, unitId: engine.id }, ctxA);
    const roll = await run("readiness-rollup", {}, ctxA);
    assert.deepEqual(roll.result.kindCoverageGaps, []);
  });

  it("a medical incident with no ambulance on the roster gaps 'ambulance'", async () => {
    await addUnit("Engine 1", "fire_engine", 40.0, -73.0);
    await addIncident("Fall injury", "medical", 40.01, -73.0);
    const roll = await run("readiness-rollup", {}, ctxA);
    assert.deepEqual(roll.result.kindCoverageGaps, ["ambulance"]);
  });

  it("a fully committed roster with no live incidents raises no gap", async () => {
    const engine = await addUnit("Engine 1", "fire_engine", 40.0, -73.0);
    await run("unit-status-advance", { id: engine.id, status: "out_of_service" }, ctxA);
    const roll = await run("readiness-rollup", {}, ctxA);
    assert.deepEqual(roll.result.kindCoverageGaps, []);
  });
});
