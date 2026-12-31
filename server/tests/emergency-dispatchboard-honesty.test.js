// Dispatch Board honesty pins — one counting rule (bands/status/kind
// sums reconcile), position-less incidents never pin at 0,0 or get a
// nearest-unit guess, kind-fit ranks before distance with ETA basis,
// dispatch lifecycle refuses illegal transitions and stand-down
// returns the incident to open, readiness rule stated, export/import
// dedupes, Calendar follow-up refuses invented times and dedupes,
// quakes list is sourced or plainly unavailable.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEmergencyServicesActions from "../domains/emergencyservices.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  assert.equal(domain, "emergency-services");
  ACTIONS.set(name, fn);
}
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`emergency-services.${name} not registered`);
  return fn(ctx, { id: null, domain: "emergency-services", type: "domain_action", data: input, meta: {} }, input);
}
before(() => registerEmergencyServicesActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in test"); };
  delete globalThis.__concordLensActions;
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const ctxAnon = { actor: { userId: "anon" }, userId: "anon" };

function seedUnit(ctx, over = {}) {
  const r = call("unit-add", ctx, { name: "TEST Unit", kind: "ambulance", station: "TEST Station", ...over });
  assert.equal(r.ok, true);
  return r.result.unit;
}
function seedIncident(ctx, over = {}) {
  const r = call("incident-create-geo", ctx, { summary: "TEST incident", kind: "medical", priority: 2, location: "TEST corner", ...over });
  assert.equal(r.ok, true);
  return r.result.incident;
}

describe("dispatch board — counts reconcile, isolation, anon", () => {
  it("bands sum to open, status/kind sums equal roster, other user and anon empty", () => {
    seedIncident(ctxA, { summary: "TEST P1", priority: 1, lat: 41.7, lng: -73.9 });
    seedIncident(ctxA, { summary: "TEST P3", priority: 3 });
    seedIncident(ctxA, { summary: "TEST P5", priority: 5, kind: "traffic" });
    const amb = seedUnit(ctxA, { name: "TEST Amb 1" });
    call("unit-position", ctxA, { id: amb.id, lat: 41.71, lng: -73.91 });
    seedUnit(ctxA, { name: "TEST Engine 1", kind: "fire_engine" });
    seedUnit(ctxA, { name: "TEST Patrol 1", kind: "patrol", status: "out_of_service" });
    const b = call("dispatch-board", ctxA).result;
    assert.equal(b.counts.openIncidents, 3);
    assert.equal(b.counts.bands.High + b.counts.bands.Medium + b.counts.bands.Low, 3);
    assert.deepEqual(b.counts.bands, { High: 1, Medium: 1, Low: 1 });
    assert.equal(b.counts.units, 3);
    assert.equal(Object.values(b.counts.unitByStatus).reduce((a, n) => a + n, 0), 3);
    assert.equal(Object.values(b.counts.unitByKind).reduce((a, n) => a + n, 0), 3);
    assert.equal(b.counts.positionedIncidents, 1);
    assert.equal(b.counts.unpositionedOpenIncidents, 2);
    assert.equal(b.counts.positionedUnits, 1);
    assert.match(b.basis, /operator-entered/i);
    assert.match(b.safety, /call 911/i);
    assert.match(b.safety, /sends no page/i);
    assert.equal(b.readiness.readinessPct, 67);
    assert.match(b.readiness.rule, /available units ÷ roster total/);
    const other = call("dispatch-board", ctxB).result;
    assert.equal(other.counts.openIncidents, 0);
    assert.equal(other.counts.units, 0);
    assert.equal(other.readiness.readinessPct, null);
    const anon = call("dispatch-board", ctxAnon).result;
    assert.equal(anon.counts.incidents, 0);
  });

  it("position-less incident (null coords) never pins at 0,0 and nearest refuses to guess", () => {
    const inc = seedIncident(ctxA, { summary: "TEST no position" });
    assert.equal(inc.lat, null);
    const amb = seedUnit(ctxA, { name: "TEST Amb" });
    call("unit-position", ctxA, { id: amb.id, lat: 41.7, lng: -73.9 });
    const map = call("map-state", ctxA).result;
    assert.equal(map.incidentPins.length, 0, "null coords must not become a 0,0 pin");
    const near = call("nearest-unit", ctxA, { incidentId: inc.id }).result;
    assert.equal(near.noPosition, true);
    assert.equal(near.recommended, null);
    const b = call("dispatch-board", ctxA).result;
    assert.equal(b.incidents[0].hasPosition, false);
  });
});

describe("dispatch lifecycle + nearest kind-fit", () => {
  it("kind-fit ranks before distance; ETA basis is straight-line at 50 km/h", () => {
    const inc = seedIncident(ctxA, { summary: "TEST medical", kind: "medical", priority: 1, lat: 41.7, lng: -73.9 });
    const engine = seedUnit(ctxA, { name: "TEST Engine near", kind: "fire_engine" });
    call("unit-position", ctxA, { id: engine.id, lat: 41.701, lng: -73.901 });
    const amb = seedUnit(ctxA, { name: "TEST Amb farther", kind: "ambulance" });
    call("unit-position", ctxA, { id: amb.id, lat: 41.75, lng: -73.95 });
    const near = call("nearest-unit", ctxA, { incidentId: inc.id }).result;
    assert.equal(near.recommended.id, amb.id, "medical incident recommends ambulance, not nearest engine");
    assert.equal(near.ranked[0].id, amb.id);
    assert.ok(near.recommended.distanceKm > 0);
    assert.equal(near.recommended.etaMinutes, Math.max(1, Math.round((near.recommended.distanceKm / 50) * 60)));
  });

  it("dispatch → en route → on scene → clear resolves; illegal jumps refused; stand-down reopens", () => {
    const inc = seedIncident(ctxA, { summary: "TEST lifecycle", lat: 41.7, lng: -73.9 });
    const amb = seedUnit(ctxA, { name: "TEST Amb life" });
    call("unit-position", ctxA, { id: amb.id, lat: 41.71, lng: -73.91 });
    const illegal = call("unit-status-advance", ctxA, { id: amb.id, status: "on_scene" });
    assert.equal(illegal.ok, false);
    assert.match(illegal.error, /illegal transition/);
    const d = call("dispatch-unit", ctxA, { incidentId: inc.id, unitId: amb.id });
    assert.equal(d.ok, true);
    assert.equal(d.result.unit.status, "dispatched");
    assert.ok(d.result.distanceKm > 0);
    // Second dispatch of the same unit refused.
    const inc2 = seedIncident(ctxA, { summary: "TEST second", lat: 41.72, lng: -73.92 });
    assert.equal(call("dispatch-unit", ctxA, { incidentId: inc2.id, unitId: amb.id }).ok, false);
    // Stand down: incident returns to open, assignee cleared.
    const stand = call("unit-status-advance", ctxA, { id: amb.id, status: "available" });
    assert.equal(stand.ok, true);
    assert.equal(stand.result.incident.status, "open");
    assert.equal(stand.result.incident.assignedUnitId, null);
    // Full run to clear resolves the incident.
    call("dispatch-unit", ctxA, { incidentId: inc.id, unitId: amb.id });
    call("unit-status-advance", ctxA, { id: amb.id, status: "en_route" });
    const onScene = call("unit-status-advance", ctxA, { id: amb.id, status: "on_scene" });
    assert.equal(onScene.result.incident.status, "on_scene");
    const clear = call("unit-status-advance", ctxA, { id: amb.id, status: "clear" });
    assert.equal(clear.result.incident.status, "resolved");
    assert.equal(clear.result.unit.status, "available");
    const tl = call("incident-timeline", ctxA, { incidentId: inc.id }).result;
    assert.ok(tl.eventCount >= 4);
    assert.ok(tl.events.some((e) => e.kind === "dispatched"));
  });

  it("triage queue order follows the stated score; board-rule breach named as board rule", () => {
    seedIncident(ctxA, { summary: "TEST low", priority: 5, kind: "other" });
    seedIncident(ctxA, { summary: "TEST critical", priority: 1 });
    seedIncident(ctxA, { summary: "TEST urgent", priority: 3 });
    const b = call("dispatch-board", ctxA).result;
    assert.equal(b.queue[0].summary, "TEST critical");
    assert.equal(b.queue[0].dispatchScore, 100 + 0 + 25);
    assert.match(b.queueRule, /not a clinical or official priority/);
    assert.match(b.queueRule, /not an official SLA/);
    assert.equal(b.alerts.length, 1);
    assert.equal(b.alerts[0].level, "critical");
  });
});

describe("dispatch export/import, calendar, quakes", () => {
  it("export/import dedupes by id with provenance", () => {
    const inc = seedIncident(ctxA, { summary: "TEST export incident", lat: 41.7, lng: -73.9 });
    seedUnit(ctxA, { name: "TEST Export Unit" });
    const exp = call("dispatch-export", ctxA).result.export;
    assert.equal(exp.kind, "concord-public-safety-dispatch-board");
    assert.match(exp.provenance, /not an official incident report/);
    const first = call("dispatch-import", ctxB, { export: exp }).result;
    assert.ok(first.totalAdded >= 2);
    const second = call("dispatch-import", ctxB, { export: exp }).result;
    assert.equal(second.totalAdded, 0);
    assert.match(second.note, /deduped/i);
    const bB = call("dispatch-board", ctxB).result;
    assert.equal(bB.incidents[0].id, inc.id);
    assert.equal(call("dispatch-import", ctxB, { export: { kind: "nope", records: {} } }).ok, false);
  });

  it("calendar follow-up refuses without a chosen time, then dedupes same time", async () => {
    const inc = seedIncident(ctxA, { summary: "TEST follow-up" });
    const refused = await call("dispatch-calendar-incident", ctxA, { incidentId: inc.id });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /no time is invented/);
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async (_ctx, _art, params) => {
      created++;
      assert.match(params.title, /Incident follow-up: TEST follow-up/);
      assert.match(params.description, /call 911/);
      return { ok: true, result: { event: { id: "evt_ps_1", title: params.title } } };
    }]]);
    const at = new Date(Date.now() + 86400000).toISOString();
    const first = await call("dispatch-calendar-incident", ctxA, { incidentId: inc.id, at });
    assert.equal(first.ok, true);
    assert.equal(first.result.deduped, false);
    const second = await call("dispatch-calendar-incident", ctxA, { incidentId: inc.id, at });
    assert.equal(second.result.deduped, true);
    assert.equal(created, 1);
  });

  it("quakes list maps USGS shape with source/fetch time; failure is plain unavailable", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        metadata: { generated: 1766600000000 },
        features: [{
          id: "us7000test",
          properties: { mag: 4.6, place: "TEST region", time: Date.now() - 3600000, updated: Date.now() - 60000, tsunami: 0, url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000test" },
          geometry: { coordinates: [-73.9, 41.7, 10] },
        }],
      }),
    });
    const r = await call("quakes-list", ctxA, { limit: 5 });
    assert.equal(r.ok, true);
    assert.equal(r.result.quakes[0].magnitude, 4.6);
    assert.equal(r.result.quakes[0].place, "TEST region");
    assert.match(r.result.source, /USGS/);
    assert.ok(r.result.fetchedAt);
    assert.match(r.result.note, /not that the ground is safe/);
    globalThis.fetch = async () => { throw new Error("down"); };
    const fail = await call("quakes-list", ctxA, {});
    assert.equal(fail.ok, false);
    assert.equal(fail.error, "USGS feed unavailable");
  });
});
