// Field Rows honesty pins — board counts reconcile on a stated basis,
// pass lines come only from logged passes, draft/approved/applied stay
// distinct, invented telemetry defaults are never presented as measured,
// the weather-driver greenness proxy is never satellite NDVI imagery,
// tank-mix "compatibility" is never claimed from a component count,
// export/import dedupes with provenance, the Calendar handoff dedupes,
// and field deletion cascades instead of orphaning child records.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAgricultureActions from "../domains/agriculture.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  assert.equal(domain, "agriculture");
  ACTIONS.set(name, fn);
}
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`agriculture.${name} not registered`);
  return fn(ctx, { id: null, domain: "agriculture", type: "domain_action", data: input, meta: {} }, input);
}
before(() => registerAgricultureActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in test"); };
  delete globalThis.__concordLensActions;
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const ctxAnon = { actor: { userId: "anon" }, userId: "anon" };

function seedField(ctx, over = {}) {
  const r = call("field-create", ctx, { name: "TEST North", acreage: 42, lat: 41.7, lng: -73.9, soilType: "loam", currentCrop: "corn", ...over });
  assert.equal(r.ok, true);
  return r.result.field;
}

describe("fieldrows board — counts reconcile, isolation, anon empty", () => {
  it("board totals are sums of the listed domain records only", () => {
    const f1 = seedField(ctxA);
    seedField(ctxA, { name: "TEST South", acreage: 58, currentCrop: "soybeans" });
    seedField(ctxB, { name: "TEST Other", acreage: 999 });
    call("grain-bins-create", ctxA, { name: "TEST Bin 1", capacityBushels: 10000, crop: "corn" });
    const bin = call("grain-bins-list", ctxA).result.bins[0];
    call("grain-bins-load", ctxA, { id: bin.id, bushels: 2500 });
    call("harvest-log", ctxA, { fieldId: f1.id, crop: "corn", acresHarvested: 40, yieldBushels: 7200 });
    const b = call("fieldrows-board", ctxA).result;
    assert.equal(b.counts.fields, 2);
    assert.equal(b.counts.totalAcres, 100);
    assert.equal(b.fields.length, 2);
    assert.equal(b.counts.grainStoredBushels, 2500);
    assert.equal(b.counts.grainCapacityBushels, 10000);
    assert.equal(b.counts.harvestedBushelsRecorded, 7200);
    assert.match(b.basis, /domain field records/i);
    assert.match(b.basis, /generic/i);
    const other = call("fieldrows-board", ctxB).result;
    assert.equal(other.counts.fields, 1);
    assert.equal(other.counts.totalAcres, 999);
    const anon = call("fieldrows-board", ctxAnon).result;
    assert.equal(anon.counts.fields, 0);
    assert.equal(anon.fields.length, 0);
  });

  it("pass lines exist only for logged planting/harvest passes, one per pass", () => {
    const f = seedField(ctxA);
    call("work-orders-create", ctxA, { fieldId: f.id, operation: "Spray", kind: "spraying", scheduledFor: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) });
    call("prescriptions-create", ctxA, { fieldId: f.id, product: "UAN-32", kind: "nitrogen", flatRate: 180 });
    let b = call("fieldrows-board", ctxA).result;
    assert.equal(b.passLines.length, 0, "planned work and draft prescriptions draw no pass line");
    call("planting-log", ctxA, { fieldId: f.id, crop: "corn", variety: "TEST hybrid", acresPlanted: 42 });
    b = call("fieldrows-board", ctxA).result;
    assert.equal(b.passLines.length, 1);
    assert.equal(b.passLines[0].kind, "planting");
    assert.equal(b.passLines[0].fieldId, f.id);
    call("harvest-log", ctxA, { fieldId: f.id, crop: "corn", acresHarvested: 42, yieldBushels: 7560 });
    b = call("fieldrows-board", ctxA).result;
    assert.equal(b.passLines.length, 2);
    assert.deepEqual(b.passLines.map((p) => p.kind).sort(), ["harvest", "planting"]);
  });

  it("prescription draft/approved and nitrogen applied stay three distinct states", () => {
    const f = seedField(ctxA);
    const rx = call("prescriptions-create", ctxA, { fieldId: f.id, product: "UAN-32", kind: "nitrogen", flatRate: 180 }).result.prescription;
    let b = call("fieldrows-board", ctxA).result;
    assert.equal(b.prescriptions[0].status, "draft");
    assert.equal(b.counts.draftPrescriptions, 1);
    assert.equal(b.counts.approvedPrescriptions, 0);
    call("prescriptions-approve", ctxA, { id: rx.id });
    const plan = call("nitrogen-plan-create", ctxA, { fieldId: f.id, targetLbsPerAcre: 180, crop: "corn" }).result.plan;
    b = call("fieldrows-board", ctxA).result;
    assert.equal(b.prescriptions[0].status, "approved");
    assert.equal(b.nitrogenPlans[0].totalApplied, 0, "approval applies nothing");
    call("nitrogen-apply", ctxA, { planId: plan.id, lbsPerAcre: 90, product: "UAN-32" });
    b = call("fieldrows-board", ctxA).result;
    assert.equal(b.nitrogenPlans[0].totalApplied, 90);
    assert.equal(b.nitrogenPlans[0].remaining, 90);
    assert.equal(b.nitrogenPlans[0].applications.length, 1);
  });

  it("equipment defaults are not presented as measured telemetry", () => {
    const eq = call("equipment-add", ctxA, { name: "TEST Tractor", kind: "tractor" }).result.equipment;
    let b = call("fieldrows-board", ctxA).result;
    assert.equal(b.equipment[0].hasTelemetry, false);
    assert.equal(b.equipment[0].fuelLevelPct, null, "invented 100% fuel must not reach the board");
    assert.equal(b.equipment[0].defLevelPct, null);
    assert.equal(b.equipment[0].speedMph, null);
    call("equipment-update-telemetry", ctxA, { id: eq.id, fuelLevelPct: 63, speedMph: 0, status: "idle" });
    b = call("fieldrows-board", ctxA).result;
    assert.equal(b.equipment[0].hasTelemetry, true);
    assert.equal(b.equipment[0].fuelLevelPct, 63);
    assert.match(b.equipment[0].telemetryBasis, /recorded update/i);
  });

  it("greenness proxy is relabelled, never satellite NDVI; tank mix claims no compatibility", () => {
    const f = seedField(ctxA);
    const s = globalThis._concordSTATE.agricultureLens;
    if (!s.ndviLayers) s.ndviLayers = new Map();
    s.ndviLayers.set("user_a", [{
      id: "ndvi_test", fieldId: f.id, index: "ndvi", lat: 41.7, lng: -73.9,
      capturedAt: "2026-12-20T00:00:00.000Z", windowDays: 30, avgIndex: 0.42,
      latestIndex: 0.45, peakIndex: 0.5, series: [{ date: "2026-12-20", value: 0.45 }],
      vigorClass: "moderate", source: "open-meteo-archive (Sentinel-2-class drivers)",
    }]);
    call("tank-mix-create", ctxA, { name: "TEST mix", components: [{ name: "A", rate: "1 qt/ac" }, { name: "B", rate: "2 oz/ac" }] });
    const b = call("fieldrows-board", ctxA).result;
    assert.equal(b.greennessLayers.length, 1);
    assert.equal(b.greennessLayers[0].isSatelliteImagery, false);
    assert.match(b.greennessLayers[0].sourceLabel, /Open-Meteo archive/i);
    assert.match(b.greennessLayers[0].sourceLabel, /not satellite/i);
    assert.doesNotMatch(b.greennessLayers[0].sourceLabel, /Sentinel-2 imagery/i);
    assert.equal(b.tankMixes[0].compatible, undefined, "component count is not a compatibility check");
    assert.match(b.tankMixes[0].compatibility, /not checked/i);
  });

  it("grain bin refusals hold: no over-capacity, no negative inventory", () => {
    const bin = call("grain-bins-create", ctxA, { name: "TEST Bin", capacityBushels: 100 }).result.bin;
    assert.equal(call("grain-bins-load", ctxA, { id: bin.id, bushels: 101 }).ok, false);
    call("grain-bins-load", ctxA, { id: bin.id, bushels: 60 });
    assert.equal(call("grain-bins-unload", ctxA, { id: bin.id, bushels: 61 }).ok, false);
    const b = call("fieldrows-board", ctxA).result;
    assert.equal(b.bins[0].currentBushels, 60);
  });
});

describe("fieldrows export/import + calendar + delete cascade", () => {
  it("export carries provenance and scope; import dedupes on second run", () => {
    const f = seedField(ctxA);
    call("planting-log", ctxA, { fieldId: f.id, crop: "corn", acresPlanted: 42 });
    call("scout-add", ctxA, { fieldId: f.id, note: "TEST aphids on edge rows", category: "pest", severity: "medium" });
    call("equipment-add", ctxA, { name: "TEST Tractor", kind: "tractor" });
    const exp = call("fieldrows-export", ctxA).result;
    assert.equal(exp.format, "concord-agriculture-fieldrows");
    assert.match(exp.scope, /domain records/i);
    assert.match(exp.scope, /generic/i);
    assert.ok(exp.exportedAt);
    const first = call("fieldrows-import", ctxB, { payload: exp }).result;
    assert.ok(first.added >= 3, `expected field+pass+scout+equipment, got ${first.added}`);
    const bb = call("fieldrows-board", ctxB).result;
    assert.equal(bb.counts.fields, 1);
    assert.equal(bb.passLines.length, 1);
    assert.equal(bb.passLines[0].fieldId, bb.fields[0].id, "pass remapped to imported field id");
    const second = call("fieldrows-import", ctxB, { payload: exp }).result;
    assert.equal(second.added, 0, "second import of same export adds nothing");
    assert.ok(second.skipped >= 3);
    assert.equal(call("fieldrows-board", ctxB).result.counts.fields, 1);
  });

  it("calendar handoff creates once, dedupes second send, refuses unscheduled", async () => {
    const f = seedField(ctxA);
    const wo = call("work-orders-create", ctxA, { fieldId: f.id, operation: "TEST spray pass", kind: "spraying", scheduledFor: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) }).result.order;
    const bare = call("work-orders-create", ctxA, { fieldId: f.id, operation: "TEST unscheduled", kind: "scouting" }).result.order;
    let calls = 0; let seen = null;
    globalThis.__concordLensActions = new Map([["calendar.events-create", (ctx, artifact, params) => {
      calls++; seen = params;
      return { ok: true, result: { event: { id: "evt_test_1", title: params.title } } };
    }]]);
    const r1 = await call("fieldrows-calendar-work-order", ctxA, { workOrderId: wo.id });
    assert.equal(r1.ok, true);
    assert.equal(r1.result.deduped, false);
    assert.match(seen.title, /TEST spray pass/);
    assert.match(seen.description, /Agriculture/);
    const r2 = await call("fieldrows-calendar-work-order", ctxA, { workOrderId: wo.id });
    assert.equal(r2.result.deduped, true);
    assert.equal(calls, 1, "second send must not create a second calendar event");
    const r3 = await call("fieldrows-calendar-work-order", ctxA, { workOrderId: bare.id });
    assert.equal(r3.ok, false);
    assert.match(r3.error, /scheduled/i);
  });

  it("field delete cascades child records and names what was removed", () => {
    const f = seedField(ctxA);
    const keep = seedField(ctxA, { name: "TEST Keep", acreage: 10 });
    call("zones-create", ctxA, { fieldId: f.id, name: "Zone A", areaAcres: 20 });
    call("prescriptions-create", ctxA, { fieldId: f.id, product: "UAN-32", flatRate: 100 });
    call("planting-log", ctxA, { fieldId: f.id, crop: "corn", acresPlanted: 42 });
    call("nitrogen-plan-create", ctxA, { fieldId: f.id, targetLbsPerAcre: 100 });
    call("work-orders-create", ctxA, { fieldId: f.id, operation: "Spray" });
    call("cost-entry-add", ctxA, { fieldId: f.id, label: "Seed", amount: 100 });
    call("scout-add", ctxA, { fieldId: f.id, note: "TEST note" });
    call("zones-create", ctxA, { fieldId: keep.id, name: "Keep zone", areaAcres: 5 });
    const r = call("fieldrows-delete-field", ctxA, { id: f.id });
    assert.equal(r.ok, true);
    assert.ok(r.result.removed.zones >= 1 && r.result.removed.prescriptions >= 1);
    assert.ok(r.result.removed.plantingPasses >= 1 && r.result.removed.workOrders >= 1);
    const b = call("fieldrows-board", ctxA).result;
    assert.equal(b.counts.fields, 1);
    assert.equal(b.fields[0].id, keep.id);
    assert.equal(b.zones.length, 1, "other field's zone survives");
    assert.equal(b.prescriptions.length, 0);
    assert.equal(b.passLines.length, 0);
    assert.equal(b.scouts.length, 0);
  });

  it("scout null coords stay null (never 0,0); field-update sets/clears/validates coords", () => {
    const f = seedField(ctxA, { lat: null, lng: null });
    const pin = call("scout-add", ctxA, { fieldId: f.id, note: "TEST no coords", lat: null, lng: null }).result.pin;
    assert.equal(pin.lat, null);
    assert.equal(pin.lng, null);
    const upd = call("field-update", ctxA, { id: f.id, lat: 42.1, lng: -73.5 });
    assert.equal(upd.ok, true);
    assert.equal(upd.result.field.lat, 42.1);
    assert.equal(call("field-update", ctxA, { id: f.id, lat: 999 }).ok, false);
    const cleared = call("field-update", ctxA, { id: f.id, lat: null, lng: null });
    assert.equal(cleared.result.field.lat, null);
    assert.equal(cleared.result.field.lng, null);
  });
});
