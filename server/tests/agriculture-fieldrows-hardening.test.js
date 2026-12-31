// Field Rows hardening pins — strict no-coercion validation, atomic
// refusals, no invented defaults/compatibility/treatment, ownership on
// every child record, import projection + multiset dedupe, cascades.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAgricultureActions from "../domains/agriculture.js";
const ACTIONS = new Map();
function call(name, ctx, input = {}) {
  return ACTIONS.get(name)(ctx, { id: null, domain: "agriculture", type: "domain_action", data: input, meta: {} }, input);
}
before(() => registerAgricultureActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});
const a = { actor: { userId: "A" }, userId: "A" };
const b = { actor: { userId: "B" }, userId: "B" };
const seed = (ctx = a, over = {}) => call("field-create", ctx, { name: "TEST F", acreage: 40, lat: 41, lng: -73, ...over }).result.field;

describe("fieldrows hardening", () => {
  it("field-update refusal is atomic; coercion never records", () => {
    const f = seed();
    assert.equal(call("field-update", a, { id: f.id, name: "CHANGED", acreage: 99, lat: 999 }).ok, false);
    const after = call("field-list", a).result.fields[0];
    assert.equal(after.name, "TEST F"); assert.equal(after.acreage, 40);
    assert.equal(call("field-create", a, { name: { toString: () => "OBJ" }, acreage: 10 }).ok, false);
    assert.equal(call("field-create", a, { name: "Y", acreage: true }).ok, false);
    assert.equal(call("field-create", a, { name: "Y", acreage: "40abc" }).ok, false);
  });
  it("equipment stores no invented telemetry; invalid updates refuse whole", () => {
    const eq = call("equipment-add", a, { name: "Tractor" }).result.equipment;
    assert.equal(eq.fuelLevelPct, null); assert.equal(eq.defLevelPct, null); assert.equal(eq.speedMph, null);
    assert.equal(call("equipment-add", a, { name: "X", lng: 999 }).ok, false);
    assert.equal(call("equipment-update-telemetry", a, { id: eq.id, lat: 999, fuelLevelPct: 50 }).ok, false);
    assert.equal(call("equipment-list", a).result.equipment[0].fuelLevelPct, null);
  });
  it("child records validate refs, ranges, dates and field acres", () => {
    const f = seed();
    assert.equal(call("imagery-attach", a, { fieldId: "foreign", url: "https://example.com/x.png" }).ok, false);
    assert.equal(call("imagery-attach", a, { fieldId: f.id, url: "javascript:alert(1)" }).ok, false);
    assert.equal(call("zones-create", a, { fieldId: f.id, name: "Z", areaAcres: 999 }).ok, false);
    assert.equal(call("prescriptions-create", a, { fieldId: f.id, product: "N", zoneRates: [{ rate: -1 }] }).ok, false);
    assert.equal(call("planting-log", a, { fieldId: f.id, crop: "corn", acresPlanted: 999 }).ok, false);
    const pass = call("planting-log", a, { fieldId: f.id, crop: "corn" }).result.pass;
    assert.equal(pass.rowSpacingInches, null); assert.equal(pass.seedingRate, null);
    assert.equal(call("harvest-log", a, { fieldId: f.id, crop: "corn", acresHarvested: 10, yieldBushels: 100, moisturePct: 500 }).ok, false);
    assert.equal(call("work-orders-create", a, { fieldId: f.id, operation: "Spray", prescriptionId: "foreign" }).ok, false);
    assert.equal(call("work-orders-create", a, { fieldId: f.id, operation: "Spray", scheduledFor: "2026-13-45" }).ok, false);
    assert.equal(call("scout-add", a, { fieldId: f.id, note: "x", lat: 999 }).ok, false);
    assert.equal(call("profit-analysis", b, { fieldId: f.id, commodityPrice: 5 }).ok, false);
    assert.equal(call("yield-map-build", a, { fieldId: "foreign", points: [{ lat: 41, lng: -73, yieldPerAcre: 100 }] }).ok, false);
    assert.equal(call("soil-grid-generate", a, { fieldId: "foreign", bounds: { minLat: 41, maxLat: 42, minLng: -74, maxLng: -73 } }).ok, false);
  });
  it("nitrogen splits sum to target and applications cannot exceed it", () => {
    const f = seed();
    assert.equal(call("nitrogen-plan-create", a, { fieldId: f.id, targetLbsPerAcre: 100, splitApplications: [{ lbsPerAcre: 999 }] }).ok, false);
    const plan = call("nitrogen-plan-create", a, { fieldId: f.id, targetLbsPerAcre: 100 }).result.plan;
    assert.equal(call("nitrogen-apply", a, { planId: plan.id, lbsPerAcre: 500 }).ok, false);
    assert.equal(call("nitrogen-plans", a).result.plans[0].totalApplied, 0);
  });
  it("tank mix claims no compatibility; work order completes once", () => {
    const f = seed();
    const mix = call("tank-mix-create", a, { name: "M", components: [{ product: "x", costPerAcre: 5 }] }).result.mix;
    assert.equal(mix.compatible, undefined); assert.match(mix.compatibility, /not checked/i);
    assert.equal(call("tank-mix-create", a, { name: "M", components: [{ costPerAcre: -5 }] }).ok, false);
    const wo = call("work-orders-create", a, { fieldId: f.id, operation: "Spray" }).result.order;
    assert.equal(call("work-orders-complete", a, { id: wo.id }).ok, true);
    assert.equal(call("work-orders-complete", a, { id: wo.id, notes: "overwrite" }).ok, false);
  });
  it("pest bench returns no treatment; unknown crop invents no yield band", () => {
    const r = call("identify-pest", a, { crop: "corn", observation: "aphid cluster sticky" });
    assert.equal(JSON.stringify(r).includes("Insecticide"), false);
    assert.match(r.result.summary, /not a diagnosis/i);
    assert.equal(call("predict-yield", a, { crop: "quinoa", acreage: 10 }).result.status, "NOT_COMPUTED");
  });
  it("import projects, strips forged linkage, multiset-dedupes", () => {
    const f = seed();
    const payload = { format: "concord-agriculture-fieldrows", exportedAt: "2026-01-01",
      fields: [{ id: "o1", name: "Same", acreage: 10, lat: 41, lng: -73 }, { id: "o2", name: "Same", acreage: 10, lat: 42, lng: -74 }],
      buckets: { grainBins: [{ name: "Bin", capacityBushels: 100, currentBushels: 9999 }],
        costEntries: [{ fieldId: "o1", label: "x", amount: -5, createdAt: "2026-01-01" }],
        workOrders: [{ fieldId: "o1", operation: "Spray", scheduledFor: "2026-05-01", createdAt: "2026-01-01", calendarEventId: "fake" }] } };
    call("fieldrows-import", a, { payload });
    const board = call("fieldrows-board", a).result;
    assert.equal(board.fields.filter((x) => x.name === "Same").length, 2);
    assert.equal(board.bins.length, 0); assert.equal(board.costEntries.length, 0);
    assert.equal(board.workOrders[0].calendarEventId, undefined);
    const again = call("fieldrows-import", a, { payload }).result;
    assert.equal(again.added, 0);
    assert.equal(f.name, "TEST F");
  });
  it("deletes cascade / clear refs instead of orphaning", () => {
    const f = seed();
    call("zones-create", a, { fieldId: f.id, name: "Z" });
    call("field-delete", a, { id: f.id });
    assert.equal(call("zones-list", a).result.zones.length, 0);
    const f2 = seed(a, { name: "TEST G" });
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    call("work-orders-create", a, { fieldId: f2.id, operation: "X", equipmentId: eq.id });
    call("equipment-delete", a, { id: eq.id });
    assert.equal(call("work-orders-list", a).result.orders[0].equipmentId, null);
  });
  it("dashboard yield basis is harvested acres, null without basis", () => {
    const f = seed(a, { acreage: 100 });
    seed(a, { name: "TEST G", acreage: 100 });
    assert.equal(call("dashboard-summary", a).result.avgYieldPerAcre, null);
    call("harvest-log", a, { fieldId: f.id, crop: "corn", acresHarvested: 10, yieldBushels: 2000 });
    assert.equal(call("dashboard-summary", a).result.avgYieldPerAcre, 200);
  });

  // ── AUDIT-27 cure pins (fail-before on 07265aeff) ──
  it("audit27 P1: zone acres are cumulative, shrink and zero refuse", () => {
    const f = seed();
    assert.equal(call("zones-create", a, { fieldId: f.id, name: "Z1", areaAcres: 30 }).ok, true);
    assert.equal(call("zones-create", a, { fieldId: f.id, name: "Z2", areaAcres: 30 }).ok, false);
    assert.equal(call("zones-create", a, { fieldId: f.id, name: "Z0", areaAcres: 0 }).ok, false);
    assert.equal(call("field-update", a, { id: f.id, acreage: 10 }).ok, false);
    assert.equal(call("field-list", a).result.fields[0].acreage, 40);
    call("planting-log", a, { fieldId: f.id, crop: "corn", acresPlanted: 35 });
    assert.equal(call("field-update", a, { id: f.id, acreage: 32 }).ok, false, "shrink below pass acres refuses");
  });
  it("audit27 P1: work-order prescription and rx zones are field-scoped", () => {
    const f = seed(); const g = seed(a, { name: "TEST G" });
    const rxG = call("prescriptions-create", a, { fieldId: g.id, product: "N", flatRate: 10 }).result.prescription;
    assert.equal(call("work-orders-create", a, { fieldId: f.id, operation: "Spray", prescriptionId: rxG.id }).ok, false);
    assert.equal(call("prescriptions-create", a, { fieldId: f.id, product: "N", zoneRates: [{ zoneId: "foreign", rate: 5 }] }).ok, false);
    const z = call("zones-create", a, { fieldId: f.id, name: "Z", areaAcres: 10 }).result.zone;
    const rx = call("prescriptions-create", a, { fieldId: f.id, product: "N", zoneRates: [{ zoneId: z.id, rate: 50 }] });
    assert.equal(rx.ok, true); assert.match(rx.result.prescription.avgRateBasis, /unweighted/i);
  });
  it("audit27 P1+P3: calendar claim is atomic, completed refuses, re-approve idempotent", async () => {
    const f = seed();
    const wo = call("work-orders-create", a, { fieldId: f.id, operation: "Spray", scheduledFor: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) }).result.order;
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      await new Promise((res) => setTimeout(res, 20)); created++;
      return { ok: true, result: { event: { id: "ev" + created, title: "x" } } };
    }]]);
    await Promise.all([
      call("fieldrows-calendar-work-order", a, { workOrderId: wo.id }),
      call("fieldrows-calendar-work-order", a, { workOrderId: wo.id }),
    ]);
    assert.equal(created, 1);
    const wo2 = call("work-orders-create", a, { fieldId: f.id, operation: "Done", scheduledFor: new Date(Date.now() + 172_800_000).toISOString().slice(0, 10) }).result.order;
    call("work-orders-complete", a, { id: wo2.id });
    assert.equal((await call("fieldrows-calendar-work-order", a, { workOrderId: wo2.id })).ok, false);
    const rx = call("prescriptions-create", a, { fieldId: f.id, product: "N", flatRate: 10 }).result.prescription;
    call("prescriptions-approve", a, { id: rx.id });
    const at = call("fieldrows-board", a).result.prescriptions[0].approvedAt;
    call("prescriptions-approve", a, { id: rx.id });
    assert.equal(call("fieldrows-board", a).result.prescriptions[0].approvedAt, at);
  });
  it("audit27 P1: import is allowlist projection with remap, forged strip, dup/size refusal", () => {
    const payload = { format: "concord-agriculture-fieldrows", exportedAt: "2026-01-01",
      fields: [{ id: "o1", name: "Imp", acreage: 10, evil: "x" }],
      equipment: [{ id: "eq1", name: "Eq", kind: "tractor", fuelLevelPct: 99, telemetryUpdatedAt: "2020-01-01T00:00:00Z", status: "working", year: 2020 }],
      buckets: {
        zones: [{ id: "z1", fieldId: "o1", name: "Z", areaAcres: 6 }, { id: "z2", fieldId: "o1", name: "Big", areaAcres: 9999 }],
        harvestPasses: [{ fieldId: "o1", crop: "corn", acresHarvested: 9999, yieldBushels: "1000" }],
        nitrogenPlans: [{ fieldId: "o1", targetLbsPerAcre: 100, totalApplied: 10, splitApplications: [{ timing: "x", lbsPerAcre: 999 }], applications: [{ lbsPerAcre: 999, product: "Forged" }] }],
        prescriptions: [{ id: "rx1", fieldId: "o1", product: "N", flatRate: 10, status: "approved", approvedAt: "2020-01-01", authoredBy: "Forged", zoneRates: [{ zoneId: "z1", rate: 5 }, { zoneId: "foreign", rate: 7 }] },
          { id: "rx2", fieldId: "o1", product: "P", status: "approved", authoredBy: "Forged", zoneRates: [{ zoneId: "z1", rate: 5 }] }],
        tankMixes: [{ id: "tm1", name: "M", components: [{ name: "A", rate: "1 qt/ac" }] }],
        workOrders: [{ fieldId: "o1", operation: "Spray", prescriptionId: "rx2", equipmentId: "eq1", tankMixId: "tm1", status: "completed", completedAt: "2020-01-01" },
          { fieldId: "o1", operation: "Forged refs", prescriptionId: "other-rx", equipmentId: "other-eq", tankMixId: "nope" }],
        costEntries: [{ fieldId: "o1", label: "x", amount: "50", perAcre: "false", evil: 1 }],
      } };
    assert.equal(call("fieldrows-import", a, { payload }).ok, true);
    const bd = call("fieldrows-board", a).result;
    assert.equal(bd.zones.length, 1); assert.equal(bd.harvestPasses.length, 0);
    assert.equal(bd.nitrogenPlans.length, 0);
    assert.equal(bd.prescriptions[0].status, "draft"); assert.equal(bd.prescriptions[0].approvedAt, undefined);
    assert.notEqual(bd.prescriptions[0].authoredBy, "Forged");
    assert.equal(bd.prescriptions.length, 1, "ghost-zone prescription skipped whole, never averaged");
    assert.equal(bd.prescriptions[0].zoneRates[0].zoneId, bd.zones[0].id, "zone ref remapped");
    assert.equal(bd.equipment[0].fuelLevelPct, null); assert.equal(bd.equipment[0].telemetryUpdatedAt, undefined);
    assert.equal(bd.equipment[0].status, "idle");
    const wo = bd.workOrders.find((o) => o.operation === "Spray");
    assert.equal(wo.prescriptionId, bd.prescriptions[0].id); assert.equal(wo.equipmentId, bd.equipment[0].id);
    assert.equal(wo.tankMixId, bd.tankMixes[0].id); assert.equal(wo.status, "scheduled"); assert.equal(wo.completedAt, undefined);
    const forged = bd.workOrders.find((o) => o.operation === "Forged refs");
    assert.equal(forged.prescriptionId, null); assert.equal(forged.equipmentId, null); assert.equal(forged.tankMixId, null);
    assert.equal(bd.costEntries[0].amount, 50); assert.equal(bd.costEntries[0].perAcre, false);
    assert.equal(bd.costEntries[0].evil, undefined); assert.equal(bd.fields[0].evil, undefined);
    assert.equal(call("fieldrows-import", a, { payload }).result.added, 0, "own re-import dedupes");
    const dup = { format: "concord-agriculture-fieldrows", fields: [{ id: "d", name: "One", acreage: 10 }, { id: "d", name: "Two", acreage: 20 }], buckets: {} };
    assert.equal(call("fieldrows-import", a, { payload: dup }).ok, false);
    const big = { format: "concord-agriculture-fieldrows", fields: [], buckets: { costEntries: Array.from({ length: 20000 }, (_, i) => ({ fieldId: "x", label: "c" + i, amount: 1 })) } };
    assert.equal(call("fieldrows-import", a, { payload: big }).ok, false);
  });
  it("audit27 P2: delete cascades clear rx/equipment/rotation refs", () => {
    const f = seed();
    const rx = call("prescriptions-create", a, { fieldId: f.id, product: "N", flatRate: 10 }).result.prescription;
    call("work-orders-create", a, { fieldId: f.id, operation: "Spray", prescriptionId: rx.id });
    call("prescriptions-delete", a, { id: rx.id });
    assert.equal(call("fieldrows-board", a).result.workOrders[0].prescriptionId, null);
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    call("telemetry-import", a, { equipmentId: eq.id, rows: [{ fuelLevelPct: 50 }] });
    call("equipment-delete", a, { id: eq.id });
    assert.equal(call("fieldrows-board", a).result.telemetrySyncs.length, 0);
    globalThis._concordSTATE.agricultureLens.rotations = new Map([["A", new Map([[f.id, [{ year: 2025, crop: "corn" }]]])]]);
    call("field-delete", a, { id: f.id });
    assert.equal(globalThis._concordSTATE.agricultureLens.rotations.get("A").has(f.id), false);
  });
  it("audit27 P2: no invented defaults, strict enums and objects", () => {
    const f = seed();
    assert.equal(call("nitrogen-plan-create", a, { fieldId: f.id, targetLbsPerAcre: 100, splitApplications: [{ timing: { x: 1 }, lbsPerAcre: 100 }] }).ok, false);
    const plan = call("nitrogen-plan-create", a, { fieldId: f.id, targetLbsPerAcre: 100 }).result.plan;
    assert.equal(plan.splitApplications[0].timing, null);
    const app = call("nitrogen-apply", a, { planId: plan.id, lbsPerAcre: 10 }).result.application;
    assert.equal(app.product, null); assert.equal(app.timing, null);
    assert.equal(call("equipment-add", a, { name: "T", kind: "spaceship" }).ok, false);
    assert.equal(call("work-orders-create", a, { fieldId: f.id, operation: "X", kind: "party" }).ok, false);
    assert.equal(call("imagery-attach", a, { fieldId: f.id, url: "https://e.com/x.png", source: "telescope" }).ok, false);
    assert.equal(call("scout-add", a, { fieldId: f.id, note: "x", category: "alien" }).ok, false);
    assert.equal(call("scout-add", a, { fieldId: f.id, note: { toString: () => "hi" } }).ok, false);
    assert.equal(call("prescriptions-create", a, { fieldId: f.id, product: { toString: () => "N" }, flatRate: 1 }).ok, false);
    const mix = call("tank-mix-create", a, { name: "M", components: [{ ratePerAcre: 1 }] }).result.mix;
    assert.equal(mix.totalCostPerAcre, null);
    assert.equal(call("predict-yield", a, { acreage: 10 }).result.status, "NOT_COMPUTED");
    assert.equal(call("predict-yield", a, { crop: "corn", soilType: "moon-dust", acreage: 10 }).result.status, "NOT_COMPUTED");
    assert.equal(call("identify-pest", a, { observation: "aphid sticky" }).ok, false);
    const soil = ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: [{ date: "2026-01-01", ph: null, organicMatter: null }] }, meta: {} }, {});
    assert.equal(soil.result.trends.ph.latest, null);
    assert.equal(JSON.stringify(soil.result).includes("Apply lime"), false);
  });
  it("audit27 P2: telemetry freshness/order, yield-map accounting, profit label, soil import, datetime", () => {
    const f = seed(a, { acreage: 12, lat: 41, lng: -73 });
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    assert.equal(call("telemetry-import", a, { equipmentId: eq.id, rows: [{ lat: 999, speedMph: -1 }] }).ok, false);
    assert.equal(call("fieldrows-board", a).result.telemetrySyncs.length, 0);
    assert.equal(call("fieldrows-board", a).result.equipment[0].telemetryUpdatedAt, undefined);
    call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-05-02T00:00:00Z", fuelLevelPct: 80 }, { ts: "2026-05-01T00:00:00Z", fuelLevelPct: 20 }] });
    assert.equal(call("fieldrows-board", a).result.equipment[0].fuelLevelPct, 80);
    const ym = call("yield-map-build", a, { fieldId: f.id, points: [{ lat: 41, lng: -73, yieldPerAcre: 200 }, { lat: 999, lng: 0, yieldPerAcre: -5 }, { lat: 41.1, lng: -73, yieldPerAcre: 999999 }] });
    assert.equal(ym.result.map.rejectedCount, 2); assert.equal(ym.result.map.fieldAvgYield, 200);
    call("harvest-log", a, { fieldId: f.id, crop: "corn", acresHarvested: 12, yieldBushels: 2400 });
    const profit = call("profit-analysis", a, { fieldId: f.id, acreage: 1000, commodityPrice: 5 }).result;
    assert.match(profit.acreageBasis, /scenario|override|supplied/i);
    assert.equal(call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: true }).ok, false);
    const grid = call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5 }).result.grid;
    assert.ok(Math.abs(grid.sampleCount - 12 / 2.5) < 0.6, `${grid.sampleCount} vs 4.8`);
    const unmatched = call("soil-grid-import-results", a, { gridId: grid.id, results: [{ pointId: "ZZZ", ph: 6 }] });
    assert.equal(unmatched.result.applied, 0); assert.equal(unmatched.result.grid.resultsImportedAt, undefined);
    call("soil-grid-import-results", a, { gridId: grid.id, results: [{ pointId: "S1", ph: 6 }] });
    const over = call("soil-grid-import-results", a, { gridId: grid.id, results: [{ pointId: "S1", ph: 7 }] });
    assert.ok(over.result.overwritten > 0);
    assert.equal(call("work-orders-create", a, { fieldId: f.id, operation: "X", scheduledFor: "2026-02-30T10:00:00Z" }).ok, false);
  });
});

describe("audit27 pass2 cure", () => {
  it("bench defaults: plan/track refuse invented soil/crop/region, rollover dates", () => {
    const f = seed();
    assert.equal(f.soilType, "", "absent field soil stays unrecorded, never loam");
    for (const input of [{ soilType: "", history: [] }, { soilType: "moon-dust", history: [{ crop: "corn" }] },
      { soilType: "loam", history: [] }, { soilType: "loam", history: [{ crop: "quinoa" }] }]) {
      const r = call("plan-crop", a, input);
      assert.ok(r.ok === false || r.result?.status === "NOT_COMPUTED", JSON.stringify(r));
      assert.equal(r.result?.recommended, undefined);
    }
    const plan = call("plan-crop", a, { soilType: "loam", history: [{ crop: "corn" }] });
    assert.equal(plan.result.recommended, "soybeans");
    assert.equal(plan.result.field.region, null, "region not invented as midwest");
    for (const input of [{ crop: "", plantDate: "2026-05-01", avgTempC: 20 },
      { crop: "quinoa", plantDate: "2026-05-01", avgTempC: 20 }]) {
      const r = call("track-season", a, input);
      assert.ok(r.ok === false || r.result?.status === "NOT_COMPUTED", JSON.stringify(r));
    }
    assert.equal(call("track-season", a, { crop: "corn", plantDate: "2026-02-30", avgTempC: 20 }).ok, false);
    assert.equal(call("track-season", a, { crop: "corn", plantDate: "2999-01-01", avgTempC: 20 }).ok, false);
  });
  it("analyze/predict bounds: all-null, impossible pH, implausible history", () => {
    const soil = (tests) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, {});
    const empty = soil([{ date: "2026-01-01", ph: null }]);
    assert.doesNotMatch(empty.result.summary, /within typical/i);
    assert.match(empty.result.summary, /no readings|nothing/i);
    const bad = soil([{ date: "2026-01-01", ph: 999 }]);
    assert.ok(bad.ok === false || !/sulfur/i.test(JSON.stringify(bad.result)));
    const pred = call("predict-yield", a, { crop: "corn", soilType: "loam", acreage: 10, history: [{ yieldPerAcre: 100000 }] });
    assert.ok(pred.result?.status === "NOT_COMPUTED" || pred.result.estimatedYieldPerAcre <= 1000, JSON.stringify(pred.result));
    const mixed = call("predict-yield", a, { crop: "corn", soilType: "loam", acreage: 10, history: [{ yieldPerAcre: 200 }, { yieldPerAcre: 100000 }] });
    assert.equal(mixed.result.historyAvg, 200);
    assert.equal(mixed.result.historyExcluded, 1);
  });
  it("yield plausibility cap direct + import; ghost zone rate never averaged", () => {
    const f = seed(a, { acreage: 10 });
    assert.equal(call("harvest-log", a, { fieldId: f.id, crop: "corn", acresHarvested: 1, yieldBushels: 1000000 }).ok, false);
    assert.equal(call("trial-entry-add", a, { trialName: "T", hybrid: "H", yieldPerAcre: 100000 }).ok, false);
    assert.equal(call("planting-log", a, { fieldId: f.id, crop: "corn", acresPlanted: 0 }).ok, false);
    assert.equal(call("tank-mix-create", a, { name: "M", components: [{}] }).ok, false);
    const r = call("fieldrows-import", a, { payload: { format: "concord-agriculture-fieldrows",
      fields: [{ id: "f1", name: "Imp", acreage: 10 }],
      buckets: {
        tankMixes: [{ name: "M", components: [{}] }],
        harvestPasses: [{ fieldId: "f1", crop: "corn", acresHarvested: 1, yieldBushels: 1000000 }],
        trialEntries: [{ trialName: "T", hybrid: "H", yieldPerAcre: 100000 }],
        prescriptions: [{ fieldId: "f1", product: "N", zoneRates: [{ rate: 10 }, { zoneId: "ghost", rate: 30 }] }],
        nitrogenPlans: [{ fieldId: "f1", targetLbsPerAcre: 100, totalApplied: 0, splitApplications: [{ lbsPerAcre: 0 }, { lbsPerAcre: 100 }] }],
      } } });
    assert.equal(r.ok, true);
    const bd = call("fieldrows-board", a).result;
    assert.equal(bd.tankMixes.length, 0); assert.equal(bd.harvestPasses.length, 0);
    assert.equal(bd.trialEntries.length, 0); assert.equal(bd.prescriptions.length, 0);
    assert.equal(bd.nitrogenPlans.length, 0);
  });
  it("absent enum/provenance defaults stay null direct + import; future import dates", () => {
    const f = seed(a, { acreage: 10 });
    assert.equal(call("equipment-add", a, { name: "T" }).result.equipment.kind, null);
    assert.equal(call("zones-create", a, { fieldId: f.id, name: "Z" }).result.zone.productivityClass, null);
    const rx = call("prescriptions-create", a, { fieldId: f.id, product: "N", flatRate: 10 }).result.prescription;
    assert.equal(rx.kind, null); assert.equal(rx.authoredBy, null);
    assert.equal(call("work-orders-create", a, { fieldId: f.id, operation: "S" }).result.order.kind, null);
    const img = call("imagery-attach", a, { fieldId: f.id, url: "https://e.com/x.png" }).result.imagery;
    assert.equal(img.source, null); assert.equal(img.capturedAt, null);
    call("fieldrows-import", a, { payload: { format: "concord-agriculture-fieldrows",
      fields: [{ id: "f1", name: "Imp", acreage: 10, createdAt: "2999-01-01" }],
      equipment: [{ id: "e1", name: "Eq" }],
      buckets: { imagery: [{ fieldId: "f1", url: "https://e.com/x.png", capturedAt: "2999-01-01" }] } } });
    const bd = call("fieldrows-board", a).result;
    const imp = bd.fields.find((x) => x.name === "Imp");
    assert.ok(imp.createdAt < "2900", imp.createdAt);
    assert.equal(bd.imagery.length, 1, "only the direct imagery; future-captured import skipped");
    assert.equal(bd.equipment.find((x) => x.name === "Eq").kind, null);
  });
  it("telemetry future/area-only/speed-zero/protocol-case", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    const area = call("telemetry-import", a, { equipmentId: eq.id, rows: [{ areaWorkedAcres: 5 }] });
    assert.ok(area.ok === false || !call("fieldrows-board", a).result.equipment[0].telemetryUpdatedAt);
    call("telemetry-import", a, { equipmentId: eq.id, rows: [
      { ts: "2999-01-01T00:00:00Z", fuelLevelPct: 10 }, { ts: "2026-01-01T00:00:00Z", fuelLevelPct: 80 }] });
    assert.equal(call("fieldrows-board", a).result.equipment[0].fuelLevelPct, 80);
    call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-01-02T00:00:00Z", speedMph: 10 }] });
    call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-01-03T00:00:00Z", speedMph: 0 }] });
    assert.notEqual(call("fieldrows-board", a).result.equipment[0].status, "working");
    assert.equal(call("telemetry-import", a, { equipmentId: eq.id, protocol: "ISOBUS", rows: [{ fuelLevelPct: 50 }] }).ok, true);
  });
  it("soil partial re-import preserves and names kept fields; tiny-field density", () => {
    const f = call("field-create", a, { name: "Tiny", acreage: 0.1, lat: 41, lng: -73 }).result.field;
    const grid = call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5 }).result.grid;
    assert.match(grid.densityBasis, /0\.1 recorded/);
    assert.equal(grid.actualAcresPerSample, 0.1);
    call("soil-grid-import-results", a, { gridId: grid.id, results: [{ pointId: "S1", ph: 6, organicMatterPct: 3 }] });
    const r = call("soil-grid-import-results", a, { gridId: grid.id, results: [{ pointId: "S1", ph: 7 }] });
    assert.equal(r.result.grid.points[0].lab.organicMatterPct, 3);
    assert.match(JSON.stringify(r.result), /organicMatterPct/);
    assert.match(r.result.note || "", /preserved|kept/i);
  });
  it("zone epsilon over cumulative refused; nitrogen zero split refused", () => {
    const f = seed(a, { acreage: 10 });
    call("zones-create", a, { fieldId: f.id, name: "Z", areaAcres: 10 });
    assert.equal(call("zones-create", a, { fieldId: f.id, name: "Z2", areaAcres: 0.0005 }).ok, false);
    assert.equal(call("nitrogen-plan-create", a, { fieldId: f.id, targetLbsPerAcre: 100,
      splitApplications: [{ lbsPerAcre: 0 }, { lbsPerAcre: 100 }] }).ok, false);
  });
  it("calendar complete/delete during in-flight send creates no surviving event", async () => {
    for (const mode of ["complete", "delete"]) {
      globalThis._concordSTATE = { dtus: new Map() };
      const f = seed(a, { acreage: 10 });
      const wo = call("work-orders-create", a, { fieldId: f.id, operation: "Spray", scheduledFor: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) }).result.order;
      let created = 0, deleted = 0, release;
      const gate = new Promise((res) => { release = res; });
      globalThis.__concordLensActions = new Map([
        ["calendar.events-create", async () => { created++; await gate; return { ok: true, result: { event: { id: "ev1", title: "t" } } }; }],
        ["calendar.events-delete", async () => { deleted++; return { ok: true, result: { deleted: true } }; }],
      ]);
      const p1 = call("fieldrows-calendar-work-order", a, { workOrderId: wo.id });
      const p2 = call("fieldrows-calendar-work-order", a, { workOrderId: wo.id });
      await new Promise((res) => setTimeout(res, 10));
      if (mode === "complete") call("work-orders-complete", a, { id: wo.id });
      else call("fieldrows-delete-field", a, { id: f.id });
      release();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1.ok, false, mode);
      assert.equal(r2.ok, false, mode);
      assert.ok(created === 0 || deleted === 1, `${mode}: created=${created} deleted=${deleted}`);
      const bd = call("fieldrows-board", a).result;
      assert.ok(bd.workOrders.every((o) => !o.calendarEventId), mode);
    }
  });
});

describe("audit27 pass3 cure3", () => {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  it("analyze summary keys on trend status; future/invalid test dates refuse", () => {
    const soil = (tests) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, {});
    for (const t of [{ n_ppm: 99999 }, { cec: 1 }, { organicMatter: 90 }]) {
      const r = soil([{ date: "2026-01-01", ...t }]);
      assert.equal(r.ok, true);
      assert.doesNotMatch(r.result.summary, /within typical/i, JSON.stringify(t));
      assert.match(r.result.summary, /outside typical|high|low/i);
    }
    assert.equal(soil([{ date: "2026-01-01", ph: 6.5 }, { date: "2999-01-01", ph: 5 }]).ok, false);
    assert.equal(soil([{ date: "not-a-date", ph: 5 }, { date: "2026-01-01", ph: 6.5 }]).ok, false);
  });
  it("water unknown crop/soil not computed; bounds on daysAhead/precip/highTemp", () => {
    const wf = (fields, forecast, daysAhead = 7) =>
      ACTIONS.get("waterSchedule")(a, { id: null, data: { fields, weatherForecast: forecast }, meta: {} }, { daysAhead });
    const fc = [{ date: today, highTemp: 80, precipInches: 0 }];
    const unknown = wf([{ name: "X", crop: "quinoa", soilType: "moon-dust", acreage: 10 }], fc);
    assert.ok(unknown.ok === false || unknown.result.fields[0].status === "NOT_COMPUTED", JSON.stringify(unknown.result));
    assert.equal(unknown.result?.fields?.[0]?.baseNeedInchesPerDay ?? null, null);
    assert.equal(wf([{ name: "X", crop: "corn", soilType: "loam", acreage: 10 }], fc, 100000).ok, false);
    assert.equal(wf([{ name: "X", crop: "corn", soilType: "loam", acreage: 10 }], fc, -5).ok, false);
    const neg = wf([{ name: "X", crop: "corn", soilType: "loam", acreage: 10 }], [{ date: today, highTemp: 80, precipInches: -5 }]);
    assert.ok(neg.ok === false || neg.result.fields[0].schedule[0].status === "NOT_COMPUTED"
      || neg.result.fields[0].schedule[0].irrigationNeededInches <= neg.result.fields[0].schedule[0].effectiveNeedInches);
    const hot = wf([{ name: "X", crop: "corn", soilType: "loam", acreage: 10 }], [{ date: today, highTemp: 9999, precipInches: 0 }]);
    assert.ok(hot.ok === false || hot.result.fields[0].schedule[0].status === "NOT_COMPUTED");
  });
  it("nested arrays capped direct and import", () => {
    const f = seed(a, { acreage: 40 });
    assert.equal(call("prescriptions-create", a, { fieldId: f.id, product: "N", zoneRates: Array.from({ length: 5000 }, () => ({ rate: 10 })) }).ok, false);
    assert.equal(call("tank-mix-create", a, { name: "M", components: Array.from({ length: 5000 }, () => ({ name: "x", costPerAcre: 1 })) }).ok, false);
    assert.equal(call("nitrogen-plan-create", a, { fieldId: f.id, targetLbsPerAcre: 100, splitApplications: Array.from({ length: 5000 }, () => ({ lbsPerAcre: 0.02 })) }).ok, false);
    globalThis._concordSTATE = { dtus: new Map() };
    call("fieldrows-import", a, { payload: { format: "concord-agriculture-fieldrows", fields: [{ id: "f1", name: "I", acreage: 40 }], buckets: {
      prescriptions: [{ fieldId: "f1", product: "N", zoneRates: Array.from({ length: 5000 }, () => ({ rate: 10 })) }],
      tankMixes: [{ name: "M", components: Array.from({ length: 5000 }, () => ({ name: "x", costPerAcre: 1 })) }],
      nitrogenPlans: [{ fieldId: "f1", targetLbsPerAcre: 100, splitApplications: Array.from({ length: 5000 }, () => ({ lbsPerAcre: 0.02 })) }],
    } } });
    const bd = call("fieldrows-board", a).result;
    assert.equal(bd.prescriptions.length, 0); assert.equal(bd.tankMixes.length, 0); assert.equal(bd.nitrogenPlans.length, 0);
  });
  it("telemetry older/untimestamped batch never overwrites timestamped state", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-06-01T00:00:00Z", fuelLevelPct: 80, speedMph: 10 }] });
    const stale = call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2025-01-01T00:00:00Z", fuelLevelPct: 10, speedMph: 0 }] });
    let view = call("fieldrows-board", a).result.equipment[0];
    assert.equal(view.fuelLevelPct, 80); assert.equal(view.status, "working");
    assert.ok(stale.result.sync.rowsStale >= 1, JSON.stringify(stale.result.sync));
    call("telemetry-import", a, { equipmentId: eq.id, rows: [{ fuelLevelPct: 10 }] });
    view = call("fieldrows-board", a).result.equipment[0];
    assert.equal(view.fuelLevelPct, 80);
  });
  it("calendar past work order refuses; field delete after send removes event", async () => {
    const f = seed(a, { acreage: 10 });
    const past = call("work-orders-create", a, { fieldId: f.id, operation: "Spray", scheduledFor: "2020-01-01" }).result.order;
    let created = 0; const deleted = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: "ev" + created, title: "t" } } }; }],
      ["calendar.events-delete", async (c, art, p) => { deleted.push(p.id); return { ok: true, result: { deleted: true } }; }],
    ]);
    assert.equal((await call("fieldrows-calendar-work-order", a, { workOrderId: past.id })).ok, false);
    assert.equal(created, 0);
    const wo = call("work-orders-create", a, { fieldId: f.id, operation: "Spray", scheduledFor: tomorrow }).result.order;
    assert.equal((await call("fieldrows-calendar-work-order", a, { workOrderId: wo.id })).ok, true);
    call("fieldrows-delete-field", a, { id: f.id });
    assert.ok(deleted.includes("ev1"), JSON.stringify(deleted));
  });
  it("soil world bounds refuse against recorded acres; import planting needs acres", () => {
    const f = call("field-create", a, { name: "F", acreage: 10, lat: 41, lng: -73 }).result.field;
    assert.equal(call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5,
      bounds: { minLat: -80, maxLat: 80, minLng: -170, maxLng: 170 } }).ok, false);
    globalThis._concordSTATE = { dtus: new Map() };
    call("fieldrows-import", a, { payload: { format: "concord-agriculture-fieldrows",
      fields: [{ id: "f1", name: "I", acreage: 10 }],
      buckets: { plantingPasses: [{ fieldId: "f1", crop: "corn" }] } } });
    assert.equal(call("fieldrows-board", a).result.plantingPasses.length, 0);
  });
});

describe("audit27 pass4 cure4", () => {
  const today = new Date().toISOString().slice(0, 10);
  it("analyze same-date conflict refuses in both orders; complementary same-date merges; latest-missing named", () => {
    const soil = (tests) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, {});
    for (const tests of [
      [{ date: "2026-01-01", ph: 5.0 }, { date: "2026-01-01", ph: 6.5 }],
      [{ date: "2026-01-01", ph: 6.5 }, { date: "2026-01-01", ph: 5.0 }],
    ]) {
      const r = soil(tests);
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.match(JSON.stringify(r), /conflict|duplicate|same.date/i);
    }
    const merged = soil([{ date: "2026-01-01", ph: 6.5 }, { date: "2026-01-01", organicMatter: 3 }]);
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.equal(merged.result.trends.ph.latest, 6.5);
    assert.equal(merged.result.trends.organicMatter.latest, 3);
    const latestMissing = soil([{ date: "2025-01-01", ph: 5.0 }, { date: "2026-01-01", organicMatter: 3 }]);
    assert.equal(latestMissing.ok, true);
    assert.match(latestMissing.result.summary, /latest/i);
    assert.doesNotMatch(latestMissing.result.summary, /ph not measured,/);
    assert.match(latestMissing.result.summary, /ph[^.]*older|older[^.]*ph/i);
  });
  it("water duplicate forecast date conflict not computed in both orders; identical duplicates compute once", () => {
    const wf = (forecast) => ACTIONS.get("waterSchedule")(a,
      { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: forecast }, meta: {} },
      { daysAhead: 1 });
    for (const fc of [
      [{ date: today, highTemp: 9999, precipInches: 0 }, { date: today, highTemp: 80, precipInches: 0 }],
      [{ date: today, highTemp: 80, precipInches: 0 }, { date: today, highTemp: 9999, precipInches: 0 }],
      [{ date: today, highTemp: 80, precipInches: 0 }, { date: today, highTemp: 90, precipInches: 0 }],
    ]) {
      const r = wf(fc);
      assert.ok(r.ok === false || /duplicate|conflict/i.test(JSON.stringify(r.result)), JSON.stringify(r.result));
      if (r.ok) assert.equal(r.result.fields[0].schedule[0].status, "NOT_COMPUTED");
    }
    const same = wf([{ date: today, highTemp: 80, precipInches: 0 }, { date: today, highTemp: 80, precipInches: 0 }]);
    assert.equal(same.ok, true);
    assert.equal(same.result.fields[0].schedule[0].irrigationNeededInches, 0.3);
  });
  it("telemetry stale/untimestamped/area-only area excluded from sync area", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-06-01T00:00:00Z", fuelLevelPct: 80, areaWorkedAcres: 5 }] });
    for (const rows of [
      [{ ts: "2025-01-01T00:00:00Z", fuelLevelPct: 10, areaWorkedAcres: 50 }],
      [{ fuelLevelPct: 10, areaWorkedAcres: 30 }],
      [{ ts: "2025-06-01T00:00:00Z", areaWorkedAcres: 25 }],
      [{ areaWorkedAcres: 12 }],
    ]) {
      const r = call("telemetry-import", a, { equipmentId: eq.id, rows });
      assert.equal(r.result.sync.rowsStale, 1, JSON.stringify(r.result.sync));
      assert.equal(r.result.sync.rowsApplied, 0, JSON.stringify(r.result.sync));
      assert.equal(r.result.sync.areaWorkedAcres, 0, JSON.stringify(r.result.sync));
    }
    const freshArea = call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-06-02T00:00:00Z", areaWorkedAcres: 7 }] });
    assert.equal(freshArea.result.sync.rowsApplied, 1);
    assert.equal(freshArea.result.sync.areaWorkedAcres, 7);
  });
  it("soil partial/non-object explicit bounds refuse; lab averages carry per-field denominators", () => {
    const f = call("field-create", a, { name: "F", acreage: 10, lat: 41, lng: -73 }).result.field;
    assert.equal(call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5,
      bounds: { maxLat: 41.01, minLng: -73.01, maxLng: -72.99 } }).ok, false);
    assert.equal(call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5, bounds: "41,-73" }).ok, false);
    assert.equal(call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5, bounds: {} }).ok, false);
    assert.equal(call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5,
      bounds: { minLat: 40.99, maxLat: 41.01, minLng: -73.01 } }).ok, false);
    const grid = call("soil-grid-generate", a, { fieldId: f.id, acresPerSample: 2.5 }).result.grid;
    call("soil-grid-import-results", a, { gridId: grid.id, results: [
      { pointId: "S1", ph: 6, organicMatterPct: 3 }, { pointId: "S2", organicMatterPct: 5 }] });
    const after = call("fieldrows-board", a).result.soilGrids.find((g) => g.id === grid.id);
    assert.equal(after.averages.ph, 6); assert.equal(after.averages.organicMatterPct, 4);
    assert.equal(after.averageCounts.ph, 1, JSON.stringify(after));
    assert.equal(after.averageCounts.organicMatterPct, 2, JSON.stringify(after));
    assert.match(after.averagesBasis, /ph[^.]*1|1[^.]*ph/i);
  });
});

describe("audit27 pass5 cure5", () => {
  it("analyze invalid reading is never laundered by a same-date duplicate merge", () => {
    const soil = (tests) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, {});
    for (const tests of [
      [{ date: "2026-01-01", ph: "abc" }, { date: "2026-01-01", ph: 6.5 }],
      [{ date: "2026-01-01", ph: 6.5 }, { date: "2026-01-01", ph: "abc" }],
      [{ date: "2026-01-01", ph: true }, { date: "2026-01-01", ph: 6.5 }],
      [{ date: "2026-01-01", ph: 999 }, { date: "2026-01-01", ph: 6.5 }],
      [{ date: "2026-01-01", ph: 6.5, organicMatter: "wet" }, { date: "2026-01-01", organicMatter: 3 }],
      [{ date: "2026-01-01", organicMatter: 3 }, { date: "2026-01-01", ph: 6.5, organicMatter: "wet" }],
    ]) {
      const r = soil(tests);
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.match(JSON.stringify(r), /ph|organicMatter/);
    }
    const ok = soil([{ date: "2026-01-01", ph: 6.5 }, { date: "2026-01-01", ph: 6.5 }]);
    assert.equal(ok.ok, true); assert.equal(ok.result.tests, 1);
  });
  it("water schedule joins on the field-local start date / timezone basis, named in the result", () => {
    const wf = (forecast, params = {}) => ACTIONS.get("waterSchedule")(a,
      { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: forecast }, meta: {} },
      { daysAhead: 7, ...params });
    const fc = Array.from({ length: 7 }, (_, i) => ({ date: `2026-06-0${i + 1}`, highTemp: 80, precipInches: 0 }));
    const r = wf(fc, { startDate: "2026-06-01", timeZone: "America/New_York" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.startDate, "2026-06-01");
    assert.match(r.result.dateBasis, /2026-06-01/);
    assert.match(r.result.dateBasis, /America\/New_York|field-local/i);
    assert.deepEqual(r.result.fields[0].schedule.map((d) => d.date), fc.map((d) => d.date));
    assert.equal(r.result.fields[0].notComputedDays, 0);
    assert.equal(r.result.fields[0].totalGallons, 7 * Math.round(0.3 * 10 * 27154));
    // Timezone alone derives that zone's today, never the server UTC date.
    const nyToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const tzOnly = wf([{ date: nyToday, highTemp: 80, precipInches: 0 }], { daysAhead: 1, timeZone: "America/New_York" });
    assert.equal(tzOnly.result.startDate, nyToday);
    assert.equal(tzOnly.result.fields[0].schedule[0].irrigationNeededInches, 0.3);
    // Forecast-only callers join from the forecast's first (field-local) date.
    const fcOnly = wf(fc.slice(0, 2), { daysAhead: 2 });
    assert.equal(fcOnly.result.startDate, "2026-06-01");
    assert.equal(fcOnly.result.fields[0].notComputedDays, 0);
    assert.equal(wf(fc, { startDate: "2026-02-30" }).ok, false);
    assert.equal(wf(fc, { timeZone: "Not/AZone" }).ok, false);
  });
  it("telemetry duplicate rows and area as-of: re-import never double-counts area", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    const batch = [{ ts: "2026-06-01T00:00:00Z", fuelLevelPct: 80, areaWorkedAcres: 50 }];
    const s1 = call("telemetry-import", a, { equipmentId: eq.id, rows: batch });
    assert.equal(s1.result.sync.areaWorkedAcres, 50);
    const s2 = call("telemetry-import", a, { equipmentId: eq.id, rows: batch });
    assert.equal(s2.result.sync.areaWorkedAcres, 0, JSON.stringify(s2.result.sync));
    assert.equal(s2.result.sync.rowsApplied, 0, JSON.stringify(s2.result.sync));
    assert.ok(s2.result.sync.rowsDuplicate === 1 || s2.result.sync.rowsStale === 1, JSON.stringify(s2.result.sync));
    assert.match(JSON.stringify(s2.result.sync), /duplicate/i);
    // Duplicate identical rows inside one batch count once.
    globalThis._concordSTATE = { dtus: new Map() };
    const eq2 = call("equipment-add", a, { name: "T2" }).result.equipment;
    const dup = call("telemetry-import", a, { equipmentId: eq2.id, rows: [...batch, ...batch] });
    assert.equal(dup.result.sync.areaWorkedAcres, 50, JSON.stringify(dup.result.sync));
    assert.equal(dup.result.sync.rowsDuplicate, 1, JSON.stringify(dup.result.sync));
    // Area-only sequence advances an area as-of: older area is stale.
    globalThis._concordSTATE = { dtus: new Map() };
    const eq3 = call("equipment-add", a, { name: "T3" }).result.equipment;
    call("telemetry-import", a, { equipmentId: eq3.id, rows: [{ ts: "2026-06-01T00:00:00Z", areaWorkedAcres: 50 }] });
    const older = call("telemetry-import", a, { equipmentId: eq3.id, rows: [{ ts: "2025-01-01T00:00:00Z", areaWorkedAcres: 50 }] });
    assert.equal(older.result.sync.rowsStale, 1, JSON.stringify(older.result.sync));
    assert.equal(older.result.sync.areaWorkedAcres, 0);
    const newer = call("telemetry-import", a, { equipmentId: eq3.id, rows: [{ ts: "2026-06-02T00:00:00Z", areaWorkedAcres: 7 }] });
    assert.equal(newer.result.sync.areaWorkedAcres, 7);
    // Untimestamped identical batch re-import is a duplicate, not new area.
    globalThis._concordSTATE = { dtus: new Map() };
    const eq4 = call("equipment-add", a, { name: "T4" }).result.equipment;
    call("telemetry-import", a, { equipmentId: eq4.id, rows: [{ areaWorkedAcres: 9 }] });
    const again = call("telemetry-import", a, { equipmentId: eq4.id, rows: [{ areaWorkedAcres: 9 }] });
    assert.equal(again.result.sync.areaWorkedAcres, 0, JSON.stringify(again.result.sync));
    assert.equal(again.result.sync.rowsDuplicate, 1, JSON.stringify(again.result.sync));
  });
});

describe("audit27 pass6 cure6", () => {
  it("analyze same-instant tests in offset vs Z form merge/conflict, order cannot flip advice", () => {
    const soil = (tests) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, {});
    const low = { date: "2026-01-01T23:30:00-05:00", ph: 5.0 };
    const okT = { date: "2026-01-02T04:30:00Z", ph: 6.5 };
    for (const tests of [[low, okT], [okT, low]]) {
      const r = soil(tests);
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.match(JSON.stringify(r), /conflict/i);
    }
    // Complementary same-instant readings merge into one test, named.
    const merged = soil([{ date: "2026-01-01T23:30:00-05:00", ph: 6.5 },
      { date: "2026-01-02T04:30:00Z", organicMatter: 3 }]);
    assert.equal(merged.ok, true, JSON.stringify(merged));
    assert.equal(merged.result.tests, 1);
    assert.equal(merged.result.trends.ph.latest, 6.5);
    assert.equal(merged.result.trends.organicMatter.latest, 3);
    assert.ok(merged.result.mergedSameDateTests.length >= 1, JSON.stringify(merged.result.mergedSameDateTests));
    // Grid alias organicMatterPct is a real reading, never silent no-data;
    // disagreeing dual aliases refuse by name.
    assert.equal(soil([{ date: "2026-01-01", ph: 6.5, organicMatterPct: "wet" }]).ok, false);
    assert.equal(soil([{ date: "2026-01-01", organicMatter: 3, organicMatterPct: 9 }]).ok, false);
    const alias = soil([{ date: "2026-01-01", organicMatterPct: 3 }]);
    assert.equal(alias.result.trends.organicMatter.latest, 3);
  });
  it("dual-alias conflicts are named, never silently preferred (water + telemetry)", () => {
    const wf = (forecast, params = {}) => ACTIONS.get("waterSchedule")(a,
      { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: forecast }, meta: {} },
      { daysAhead: 1, startDate: "2026-06-01", ...params });
    const conflict = wf([{ date: "2026-06-01", highTemp: 80, precipInches: 0, precip: 5 }]);
    assert.equal(conflict.result.fields[0].schedule[0].status, "NOT_COMPUTED", JSON.stringify(conflict.result));
    assert.match(JSON.stringify(conflict.result), /precip[^"]*conflict|conflict[^"]*precip/i);
    const equal = wf([{ date: "2026-06-01", highTemp: 80, precipInches: "0.1", precip: 0.1 }]);
    assert.equal(equal.result.fields[0].schedule[0].irrigationNeededInches, 0.2, JSON.stringify(equal.result));
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    const bad = call("telemetry-import", a, { equipmentId: eq.id, rows: [
      { ts: "2026-06-01T00:00:00Z", areaWorkedAcres: 50, area: 5, fuelLevelPct: 80, fuel: 10 }] });
    assert.equal(bad.ok, false, JSON.stringify(bad));
    assert.match(JSON.stringify(bad), /alias|conflict/i);
    // A conflicted field is dropped and named; unconflicted fields still file.
    const mixed = call("telemetry-import", a, { equipmentId: eq.id, rows: [
      { ts: "2026-06-01T00:00:00Z", areaWorkedAcres: 50, fuelLevelPct: 80, fuel: 10 }] });
    assert.equal(mixed.ok, true, JSON.stringify(mixed));
    assert.equal(mixed.result.sync.areaWorkedAcres, 50);
    assert.match(JSON.stringify(mixed.result.sync), /alias|conflict/i);
    assert.equal(call("fieldrows-board", a).result.equipment[0].fuelLevelPct, null);
    assert.equal(mixed.result.equipment.telemetryRowKeys, undefined);
    assert.equal(call("equipment-list", a).result.equipment[0].telemetryRowKeys, undefined);
  });
  it("telemetry enriched duplicate counts area once; dedupe keys never evict", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    const within = call("telemetry-import", a, { equipmentId: eq.id, rows: [
      { ts: "2026-06-01T00:00:00Z", areaWorkedAcres: 50 },
      { ts: "2026-06-01T00:00:00Z", areaWorkedAcres: 50, fuelLevelPct: 80 }] });
    assert.equal(within.result.sync.areaWorkedAcres, 50, JSON.stringify(within.result.sync));
    assert.equal(call("fieldrows-board", a).result.equipment[0].fuelLevelPct, 80);
    globalThis._concordSTATE = { dtus: new Map() };
    const eq2 = call("equipment-add", a, { name: "T2" }).result.equipment;
    call("telemetry-import", a, { equipmentId: eq2.id, rows: [{ areaWorkedAcres: 50 }] });
    const enrichedAgain = call("telemetry-import", a, { equipmentId: eq2.id, rows: [{ areaWorkedAcres: 50, fuelLevelPct: 80 }] });
    assert.equal(enrichedAgain.result.sync.areaWorkedAcres, 0, JSON.stringify(enrichedAgain.result.sync));
    // >10,000 applied untimestamped rows: the first row is still a duplicate.
    globalThis._concordSTATE = { dtus: new Map() };
    const eq3 = call("equipment-add", a, { name: "T3" }).result.equipment;
    const firstRow = { areaWorkedAcres: 1, lat: 40 };
    call("telemetry-import", a, { equipmentId: eq3.id, rows: [firstRow] });
    for (let base = 1; base <= 10000; base += 5000) {
      const rows = Array.from({ length: Math.min(5000, 10001 - base) },
        (_, i) => ({ areaWorkedAcres: 1, lat: 40 + (base + i) / 100000 }));
      call("telemetry-import", a, { equipmentId: eq3.id, rows });
    }
    const again = call("telemetry-import", a, { equipmentId: eq3.id, rows: [{ ...firstRow }] });
    assert.equal(again.result.sync.rowsDuplicate, 1, JSON.stringify(again.result.sync));
    assert.equal(again.result.sync.areaWorkedAcres, 0, JSON.stringify(again.result.sync));
    assert.match(JSON.stringify(again.result.sync), /dedupe|duplicate/i);
  });
  it("spray window hours are field-local, zone named in the result", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({
      ok: true,
      json: async () => ({
        timezone: "America/Los_Angeles", utc_offset_seconds: -25200,
        hourly: {
          time: ["2026-06-01T02:00", "2026-06-01T12:00"],
          temperature_2m: [65, 70], wind_speed_10m: [4, 5],
          precipitation: [0, 0], precipitation_probability: [0, 0],
          relative_humidity_2m: [60, 50],
        },
      }),
    }));
    try {
      const r = await ACTIONS.get("spray-window-advisor")(a, { id: null, data: {}, meta: {} },
        { lat: 37.7, lng: -122.4, horizonHours: 12 });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.result.timeZone, "America/Los_Angeles", JSON.stringify(r.result));
      assert.match(JSON.stringify(r.result), /field-local/i);
      assert.match(r.result.hours[0].reasons.join(";"), /night/i);
      assert.doesNotMatch(r.result.hours[1].reasons.join(";"), /night/i);
    } finally { _resetWeatherFeedForTests(); }
  });
});

describe("audit27 pass7 cure7", () => {
  it("merged soil group sorts/spans by its latest instant; naive datetime zone named", () => {
    const soil = (tests) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, {});
    const r = soil([
      { date: "2026-01-01", organicMatter: 3 },
      { date: "2026-01-01T23:30:00-05:00", ph: 5.0 },
      { date: "2026-01-02T00:00:00Z", ph: 6.5 },
    ]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.trends.ph.latest, 5.0, JSON.stringify(r.result));
    assert.match(JSON.stringify(r.result.recommendations), /lime/i);
    assert.equal(r.result.span.to, "2026-01-01T23:30:00-05:00", JSON.stringify(r.result.span));
    const naive = soil([{ date: "2026-01-01T23:30:00", ph: 5.0 }]);
    assert.equal(naive.ok, true, JSON.stringify(naive));
    assert.match(JSON.stringify(naive.result), /naive/i);
    assert.match(JSON.stringify(naive.result), /server timezone/i);
  });
  it("water timezone alias conflict, impossible forecast time, null precip alias are named", () => {
    const wf = (forecast, params = {}) => ACTIONS.get("waterSchedule")(a,
      { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: forecast }, meta: {} },
      { daysAhead: 1, startDate: "2026-06-01", ...params });
    const tz = wf([], { timeZone: "America/New_York", timezone: "America/Los_Angeles" });
    assert.equal(tz.ok, false, JSON.stringify(tz));
    assert.match(JSON.stringify(tz), /alias|conflict/i);
    const badTime = wf([{ date: "2026-06-01T25:00:00Z", highTemp: 80, precipInches: 0 }]);
    assert.equal(badTime.result.fields[0].schedule[0].status, "NOT_COMPUTED", JSON.stringify(badTime.result));
    assert.match(badTime.result.forecastBasis, /invalid/i);
    const nullAlias = wf([{ date: "2026-06-01", highTemp: 80, precipInches: null, precip: 5 }]);
    assert.equal(nullAlias.result.fields[0].schedule[0].status, "NOT_COMPUTED", JSON.stringify(nullAlias.result));
    assert.match(JSON.stringify(nullAlias.result), /precip alias|alias conflict/i);
  });
  it("telemetry lon alias files, naive ts zone named, update strips dedupe keys", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    const r = call("telemetry-import", a, { equipmentId: eq.id, rows: [
      { ts: "2026-06-01T00:00:00Z", lat: 40, lon: -93, fuelLevelPct: 80 }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(call("fieldrows-board", a).result.equipment[0].lng, -93);
    globalThis._concordSTATE = { dtus: new Map() };
    const eq2 = call("equipment-add", a, { name: "T2" }).result.equipment;
    const naive = call("telemetry-import", a, { equipmentId: eq2.id, rows: [
      { ts: "2026-06-01T00:00:00", areaWorkedAcres: 50 }] });
    assert.match(JSON.stringify(naive.result.sync), /naive/i);
    assert.match(JSON.stringify(naive.result.sync), /server timezone/i);
    call("telemetry-import", a, { equipmentId: eq2.id, rows: [
      { ts: "2026-06-02T00:00:00Z", fuelLevelPct: 80 }] });
    const upd = call("equipment-update-telemetry", a, { id: eq2.id, fuelLevelPct: 70 });
    assert.equal(upd.result.equipment.telemetryRowKeys, undefined, JSON.stringify(upd.result.equipment));
  });
  it("weather soil as-of + stale surfaced; spray inch, missing hours, gap windows", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    let seenUrl = "";
    const mock = async (action, payload, params) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async (url) => { seenUrl = String(url); return { ok: true, json: async () => payload }; });
      try { return await ACTIONS.get(action)(a, { id: null, data: {}, meta: {} }, params); }
      finally { _resetWeatherFeedForTests(); }
    };
    const wx = await mock("weather-for-field", {
      timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01"], temperature_2m_max: [30], temperature_2m_min: [18], precipitation_sum: [0], et0_fao_evapotranspiration: [4] },
      hourly: { time: ["2026-06-01T00:00", "2026-06-01T01:00"], soil_moisture_0_to_1cm: [0.11, 0.22], soil_temperature_0cm: [15, 16] },
    }, { lat: 41.7, lng: -73.9 });
    assert.equal(wx.result.currentSoilMoistureAt, "2026-06-01T00:00", JSON.stringify(wx.result));
    assert.equal(typeof wx.result.stale, "boolean", JSON.stringify(wx.result));
    assert.ok(wx.result.fetchedAt, JSON.stringify(wx.result));
    const sprayPayload = (hourly) => ({ timezone: "America/New_York", utc_offset_seconds: -14400, hourly });
    const gap = await mock("spray-window-advisor", sprayPayload({
      time: ["2026-06-01T12:00", "2026-06-01T13:00", "2026-06-01T15:00", "2026-06-01T16:00"],
      temperature_2m: [70, 70, 70, 70], wind_speed_10m: [5, 5, 5, 5],
      precipitation: [0, 0, 0, 0], precipitation_probability: [0, 0, 0, 0], relative_humidity_2m: [50, 50, 50, 50],
    }), { lat: 41.7, lng: -73.9, horizonHours: 12 });
    assert.match(seenUrl, /precipitation_unit=inch/);
    assert.equal(gap.result.windows.length, 2, JSON.stringify(gap.result.windows));
    assert.equal(typeof gap.result.stale, "boolean", JSON.stringify(gap.result));
    assert.ok(gap.result.fetchedAt, JSON.stringify(gap.result));
    const missing = await mock("spray-window-advisor", sprayPayload({
      time: ["2026-06-01T12:00", "2026-06-01T13:00"],
      temperature_2m: [null], wind_speed_10m: [null],
      precipitation: [null], precipitation_probability: [null], relative_humidity_2m: [null],
    }), { lat: 41.7, lng: -73.9, horizonHours: 12 });
    assert.equal(missing.result.hours[0].tempF, null, JSON.stringify(missing.result.hours[0]));
    assert.notEqual(missing.result.hours[0].rating, "ideal");
    assert.notEqual(missing.result.hours[1].rating, "ideal");
    assert.equal(missing.result.idealHourCount, 0);
  });
});

describe("audit27 pass8 cure8", () => {
  it("soil per-reading latest, null alias, data-vs-params conflict", () => {
    const soil = (tests, params = {}) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, params);
    const r = soil([
      { date: "2026-01-01", ph: 5.0 },
      { date: "2026-01-01T23:30:00-05:00", organicMatter: 3 },
      { date: "2026-01-02T00:00:00Z", ph: 6.5 },
    ]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.trends.ph.latest, 6.5, JSON.stringify(r.result.trends));
    assert.doesNotMatch(JSON.stringify(r.result.recommendations), /lime/i);
    assert.equal(soil([{ date: "2026-01-01", organicMatter: null, organicMatterPct: 3, ph: 6.5 }]).ok, false);
    assert.equal(soil([{ date: "2026-01-01", ph: 5 }], { soilTests: [{ date: "2026-01-01", ph: 6.5 }] }).ok, false);
  });
  it("water offset row joins field-local day; null coords never fetch 0,0; startDate conflict named", async () => {
    const wf = (forecast, params = {}, dataOver = {}) => ACTIONS.get("waterSchedule")(a,
      { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: forecast, ...dataOver }, meta: {} },
      { daysAhead: 2, startDate: "2026-06-01", ...params });
    const r = wf([{ date: "2026-06-01T23:30:00-05:00", highTemp: 80, precipInches: 0 }], { timeZone: "America/New_York" });
    assert.equal(r.result.fields[0].schedule[0].status, "NOT_COMPUTED", JSON.stringify(r.result.fields[0].schedule));
    assert.equal(r.result.fields[0].schedule[1].irrigationNeededInches, 0.3);
    assert.equal(wf([], {}, { startDate: "2026-07-01" }).ok, false);
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    let seenUrl = "";
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async (url) => { seenUrl = String(url); return { ok: true, json: async () => ({ timezone: "Etc/GMT", utc_offset_seconds: 0, daily: { time: ["2026-06-01"], temperature_2m_max: [80], precipitation_sum: [0] } }) }; });
    try {
      const fetched = await ACTIONS.get("waterSchedule")(a,
        { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: null, lng: null }], weatherForecast: [] }, meta: {} },
        { daysAhead: 1, fetchForecast: true });
      assert.equal(seenUrl, "", seenUrl);
      assert.equal(fetched.result.forecastSource.status, "NOT_COMPUTED", JSON.stringify(fetched.result));
    } finally { _resetWeatherFeedForTests(); }
  });
  it("telemetry date-only basis, null lon alias, lat-only clears stale lng", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    const dated = call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-06-01", fuelLevelPct: 80 }] });
    assert.match(dated.result.sync.timestampBasis, /date-only/i);
    assert.match(dated.result.sync.timestampBasis, /UTC/i);
    globalThis._concordSTATE = { dtus: new Map() };
    const eq2 = call("equipment-add", a, { name: "T2" }).result.equipment;
    const nullAlias = call("telemetry-import", a, { equipmentId: eq2.id, rows: [{ ts: "2026-06-01T00:00:00Z", lng: -93, lon: null, lat: 40 }] });
    assert.match(JSON.stringify(nullAlias.result.sync.aliasConflicts), /lng|lon/i);
    globalThis._concordSTATE = { dtus: new Map() };
    const eq3 = call("equipment-add", a, { name: "T3" }).result.equipment;
    call("telemetry-import", a, { equipmentId: eq3.id, rows: [{ ts: "2026-06-01T00:00:00Z", lat: 40, lng: -93 }] });
    const half = call("telemetry-import", a, { equipmentId: eq3.id, rows: [{ ts: "2026-06-02T00:00:00Z", lat: 41 }] });
    assert.equal(call("fieldrows-board", a).result.equipment[0].lng, null);
    assert.equal(typeof half.result.sync.coordinateBasis, "string");
  });
  it("weather today dated, null values stay null, soil moisture range", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({ ok: true, json: async () => ({
      timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2020-01-01"], temperature_2m_max: [null], temperature_2m_min: [null], precipitation_sum: [null], et0_fao_evapotranspiration: [null] },
      hourly: { time: ["2020-01-01T00:00"], soil_moisture_0_to_1cm: [11], soil_temperature_0cm: [10] },
    }) }));
    try {
      const r = await ACTIONS.get("weather-for-field")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9 });
      assert.equal(r.result.today.date, "2020-01-01", JSON.stringify(r.result.today));
      assert.equal(r.result.today.isFieldLocalToday, false);
      assert.equal(r.result.today.tempMax, null);
      assert.equal(r.result.currentSoilMoisture, null, JSON.stringify(r.result));
    } finally { _resetWeatherFeedForTests(); }
  });
  it("spray past window, impossible values and Feb 30 are never ideal/next", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (hourly) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => ({ timezone: "America/New_York", utc_offset_seconds: -14400, hourly }) }));
      try { return await ACTIONS.get("spray-window-advisor")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9, horizonHours: 12 }); }
      finally { _resetWeatherFeedForTests(); }
    };
    const ideal = { temperature_2m: [70, 70], wind_speed_10m: [5, 5], precipitation: [0, 0], precipitation_probability: [0, 0], relative_humidity_2m: [50, 50] };
    const past = await mock({ time: ["2020-01-01T12:00", "2020-01-01T13:00"], ...ideal });
    assert.equal(past.result.nextWindow, null, JSON.stringify(past.result));
    assert.match(JSON.stringify(past.result), /past|elapsed/i);
    const neg = await mock({ time: ["2026-06-01T12:00"], temperature_2m: [70], wind_speed_10m: [5], precipitation: [-1], precipitation_probability: [-50], relative_humidity_2m: [-20] });
    assert.equal(neg.result.hours[0].rating, "not-computed", JSON.stringify(neg.result.hours[0]));
    assert.equal(neg.result.idealHourCount, 0);
    const feb30 = await mock({ time: ["2026-02-30T12:00"], temperature_2m: [70], wind_speed_10m: [5], precipitation: [0], precipitation_probability: [0], relative_humidity_2m: [50] });
    assert.equal(feb30.result.hours[0].rating, "not-computed", JSON.stringify(feb30.result.hours[0]));
    assert.equal(feb30.result.windows.length, 0);
  });
});

describe("audit27 pass9 cure9", () => {
  it("soil empty-string alias refuses; date-only ordering instant named", () => {
    const soil = (tests) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, {});
    assert.equal(soil([{ date: "2026-01-01", organicMatter: "", organicMatterPct: 3, ph: 6.5 }]).ok, false);
    assert.equal(soil([{ date: "2026-01-01", organicMatter: 3, organicMatterPct: " " }]).ok, false);
    const r = soil([
      { date: "2026-01-01T23:30:00-05:00", ph: 6.5 },
      { date: "2026-01-02", ph: 5.0 },
    ]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(r.result.dateBasis, /date-only[^.]*?(noon|ordering|instant|12:00)/i, r.result.dateBasis);
  });
  it("water missing/empty precip not computed; fetch merge by join day; coord conflict named", async () => {
    const wf = (forecast, params = {}, dataOver = {}) => ACTIONS.get("waterSchedule")(a,
      { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: forecast, ...dataOver }, meta: {} },
      { daysAhead: 2, startDate: "2026-06-01", ...params });
    const missing = wf([{ date: "2026-06-01", highTemp: 80 }]);
    assert.equal(missing.result.fields[0].schedule[0].status, "NOT_COMPUTED", JSON.stringify(missing.result.fields[0].schedule[0]));
    assert.equal(missing.result.fields[0].schedule[0].precipExpectedInches, null);
    const emptyAlias = wf([{ date: "2026-06-01", highTemp: 80, precipInches: "", precip: 0 }]);
    assert.equal(emptyAlias.result.fields[0].schedule[0].status, "NOT_COMPUTED", JSON.stringify(emptyAlias.result));
    assert.match(JSON.stringify(emptyAlias.result), /precip alias|alias conflict/i);
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (payload, params, data) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
      try { return await ACTIONS.get("waterSchedule")(a, { id: null, data, meta: {} }, params); }
      finally { _resetWeatherFeedForTests(); }
    };
    const merged = await mock({
      timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01", "2026-06-02"], temperature_2m_max: [80, 80], precipitation_sum: [0, 0] },
    }, { daysAhead: 2, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7, lng: -73.9 }],
        weatherForecast: [{ date: "2026-06-01T23:30:00-05:00", highTemp: 95, precipInches: 0 }] });
    assert.equal(merged.result.fields[0].schedule[0].irrigationNeededInches, 0.3, JSON.stringify(merged.result.fields[0].schedule));
    assert.notEqual(merged.result.fields[0].schedule[1].status, "NOT_COMPUTED", JSON.stringify(merged.result.fields[0].schedule));
    assert.deepEqual(merged.result.forecastProvenance.callerSuppliedForecastDays, ["2026-06-02"], JSON.stringify(merged.result.forecastProvenance));
    const coord = await mock({
      timezone: "Etc/GMT", daily: { time: ["2026-06-01"], temperature_2m_max: [80], precipitation_sum: [0] },
    }, { daysAhead: 1, fetchForecast: true, lat: 0, lng: 0 },
      { lat: 41.7, lng: -73.9, fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: [] });
    assert.ok(coord.ok === false || /conflict/i.test(JSON.stringify(coord.result)), JSON.stringify(coord));
  });
  it("telemetry empty alias, numeric ts basis, manual half-clear basis", () => {
    const eq = call("equipment-add", a, { name: "T" }).result.equipment;
    const emptyAlias = call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-06-01T00:00:00Z", lng: -93, lon: "", lat: 40 }] });
    assert.match(JSON.stringify(emptyAlias.result.sync.aliasConflicts), /lng|lon/i, JSON.stringify(emptyAlias.result.sync));
    globalThis._concordSTATE = { dtus: new Map() };
    const eq2 = call("equipment-add", a, { name: "T2" }).result.equipment;
    const numeric = call("telemetry-import", a, { equipmentId: eq2.id, rows: [
      { ts: 1717200000000, fuelLevelPct: 80 },
      { ts: "2026-06-01T00:00:00Z", fuelLevelPct: 70 },
    ] });
    assert.match(numeric.result.sync.timestampBasis, /invalid|non-string|numeric|epoch/i, numeric.result.sync.timestampBasis);
    globalThis._concordSTATE = { dtus: new Map() };
    const eq3 = call("equipment-add", a, { name: "T3", lat: 40, lng: -93 }).result.equipment;
    const cleared = call("equipment-update-telemetry", a, { id: eq3.id, lat: null });
    assert.equal(typeof cleared.result.coordinateBasis, "string", JSON.stringify(cleared.result));
    assert.ok(cleared.result.coordinateBasis.length > 0);
  });
  it("weather impossible daily values not presented today or forecast7", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({ ok: true, json: async () => ({
      timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01"], temperature_2m_max: [999], temperature_2m_min: [888], precipitation_sum: [-50], et0_fao_evapotranspiration: [-5] },
      hourly: { time: ["2026-06-01T00:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] },
    }) }));
    try {
      const r = await ACTIONS.get("weather-for-field")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9 });
      assert.equal(r.result.today.tempMax, null, JSON.stringify(r.result.today));
      assert.equal(r.result.today.tempMin, null);
      assert.equal(r.result.today.precipSum, null);
      assert.equal(r.result.today.et0, null);
      assert.equal(r.result.forecast7[0].tempMax, null, JSON.stringify(r.result.forecast7[0]));
      assert.match(JSON.stringify(r.result), /impossible/i, JSON.stringify(r.result));
    } finally { _resetWeatherFeedForTests(); }
  });
  it("spray bogus zone no next, null offset stays null, duplicate hour once", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (payload) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
      try { return await ACTIONS.get("spray-window-advisor")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9, horizonHours: 12 }); }
      finally { _resetWeatherFeedForTests(); }
    };
    const ideal = { temperature_2m: [70, 70], wind_speed_10m: [5, 5], precipitation: [0, 0], precipitation_probability: [0, 0], relative_humidity_2m: [50, 50] };
    const bogus = await mock({ timezone: "Bogus/Zone", utc_offset_seconds: "garbage",
      hourly: { time: ["2020-01-01T12:00", "2020-01-01T13:00"], ...ideal } });
    assert.equal(bogus.result.nextWindow, null, JSON.stringify(bogus.result));
    assert.match(JSON.stringify(bogus.result), /unknown|uncheckable|could not/i, bogus.result.summary);
    const nullOffset = await mock({ timezone: undefined, utc_offset_seconds: null,
      hourly: { time: ["2020-01-01T12:00", "2020-01-01T13:00"], ...ideal } });
    assert.equal(nullOffset.result.utcOffsetSeconds, null, JSON.stringify(nullOffset.result));
    assert.equal(nullOffset.result.nextWindow, null, JSON.stringify(nullOffset.result));
    const dup = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      hourly: { time: ["2026-06-01T12:00", "2026-06-01T12:00"], ...ideal } });
    assert.equal(dup.result.idealHourCount, 1, JSON.stringify(dup.result));
    assert.equal(dup.result.windows.length, 1, JSON.stringify(dup.result.windows));
  });
});

describe("audit27 pass10 cure10", () => {
  it("soil duplicate null/empty reading beside valid refuses; empty source beside valid refuses", () => {
    const soil = (tests, params = {}) => ACTIONS.get("analyze-soil")(a, { id: null, data: { soilTests: tests }, meta: {} }, params);
    assert.equal(soil([{ date: "2026-01-01", ph: null }, { date: "2026-01-01", ph: 6.5 }]).ok, false);
    assert.equal(soil([{ date: "2026-01-01", ph: "" }, { date: "2026-01-01", ph: 5.0 }]).ok, false);
    assert.equal(soil([{ date: "2026-01-01", organicMatterPct: null }, { date: "2026-01-01", organicMatter: 3 }]).ok, false);
    assert.equal(soil([{ date: "2026-01-01", ph: 6.5 }], { soilTests: [] }).ok, false);
    assert.equal(soil([{ date: "2026-01-01", ph: 6.5 }], { soilTests: null }).ok, false);
    // Lone null in a complementary duplicate is not measured, still merges.
    const lone = soil([{ date: "2026-01-01", ph: null, organicMatter: 3 }, { date: "2026-01-01", organicMatter: 3 }]);
    assert.equal(lone.ok, true, JSON.stringify(lone));
  });
  it("water unusable caller row does not suppress fetched; all-field coordinates checked; empty aliases refuse", async () => {
    const wf = (forecast, params = {}, dataOver = {}) => ACTIONS.get("waterSchedule")(a,
      { id: null, data: { fields: [{ fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: forecast, ...dataOver }, meta: {} },
      { daysAhead: 2, startDate: "2026-06-01", ...params });
    assert.equal(wf([{ date: "2026-06-01", highTemp: 80, precipInches: 0 }], { timeZone: "", timezone: "America/New_York" }).ok, false);
    assert.equal(wf([{ date: "2026-06-01", highTemp: 80, precipInches: 0 }], { startDate: "" }, { startDate: "2026-06-01" }).ok, false);
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (payload, params, data) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
      try { return await ACTIONS.get("waterSchedule")(a, { id: null, data, meta: {} }, params); }
      finally { _resetWeatherFeedForTests(); }
    };
    const payload = { timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01", "2026-06-02"], temperature_2m_max: [80, 80], precipitation_sum: [0, 0] } };
    const field1 = { fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7, lng: -73.9 };
    const missingPrecip = await mock(payload,
      { daysAhead: 2, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [field1], weatherForecast: [{ date: "2026-06-01", highTemp: 95 }] });
    assert.notEqual(missingPrecip.result.fields[0].schedule[0].status, "NOT_COMPUTED", JSON.stringify(missingPrecip.result.fields[0].schedule));
    assert.equal(missingPrecip.result.fields[0].schedule[0].highTemp, 80);
    assert.ok(!missingPrecip.result.forecastProvenance.callerSuppliedForecastDays.includes("2026-06-01"), JSON.stringify(missingPrecip.result.forecastProvenance));
    assert.match(missingPrecip.result.forecastProvenance.note, /not used|did not take precedence|missing precip/i, missingPrecip.result.forecastProvenance.note);
    const badHigh = await mock(payload,
      { daysAhead: 2, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [field1], weatherForecast: [{ date: "2026-06-01", highTemp: 9999, precipInches: 0 }] });
    assert.equal(badHigh.result.fields[0].schedule[0].highTemp, 80, JSON.stringify(badHigh.result.fields[0].schedule));
    const distant = await mock(payload,
      { daysAhead: 1, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [field1, { fieldId: "f2", name: "Y", crop: "corn", soilType: "loam", acreage: 10, lat: 35.0, lng: -120.0 }], weatherForecast: [] });
    assert.equal(distant.ok, false, JSON.stringify(distant));
    assert.match(distant.error, /coordinate/i, distant.error);
    const noCoords = await mock(payload,
      { daysAhead: 1, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [field1, { fieldId: "f2", name: "Y", crop: "corn", soilType: "loam", acreage: 10 }], weatherForecast: [] });
    assert.match(noCoords.result.forecastProvenance.note, /no recorded coordinates|attributed/i, noCoords.result.forecastProvenance.note);
  });
  it("weather impossible/duplicate daily dates excluded and named; garbage values invalid, not not-returned", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (payload) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
      try { return await ACTIONS.get("weather-for-field")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9 }); }
      finally { _resetWeatherFeedForTests(); }
    };
    const feb30 = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-02-30", "2026-03-01"], temperature_2m_max: [30, 31], temperature_2m_min: [18, 19], precipitation_sum: [0, 0], et0_fao_evapotranspiration: [4, 4] },
      hourly: { time: ["2026-02-30T00:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } });
    assert.equal(feb30.result.today.date, "2026-03-01", JSON.stringify(feb30.result.today));
    assert.deepEqual(feb30.result.forecast7.map((d) => d.date), ["2026-03-01"]);
    assert.match(feb30.result.dailyBasis + feb30.result.timeBasis, /impossible|invalid/i);
    assert.equal(feb30.result.currentSoilMoistureAt, null);
    assert.equal(feb30.result.currentSoilMoisture, null);
    const dup = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01", "2026-06-01", "2026-06-02"], temperature_2m_max: [30, 10, 31], temperature_2m_min: [18, 5, 19], precipitation_sum: [0, 50, 0], et0_fao_evapotranspiration: [4, 4, 4] },
      hourly: { time: ["2026-06-01T00:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } });
    assert.deepEqual(dup.result.forecast7.map((d) => d.date), ["2026-06-02"], JSON.stringify(dup.result.forecast7));
    assert.match(dup.result.dailyBasis, /duplicate/i, dup.result.dailyBasis);
    const garbage = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01"], temperature_2m_max: ["garbage"], temperature_2m_min: [true], precipitation_sum: ["wet"], et0_fao_evapotranspiration: [{}] },
      hourly: { time: ["2026-06-01T00:00"], soil_moisture_0_to_1cm: ["damp"], soil_temperature_0cm: [10] } });
    assert.equal(garbage.result.today.tempMax, null);
    assert.match(garbage.result.dailyBasis, /invalid/i, garbage.result.dailyBasis);
    assert.match(garbage.result.soilMoistureBasis, /invalid/i, garbage.result.soilMoistureBasis);
    const order = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-02", "2026-06-01"], temperature_2m_max: [31, 30], temperature_2m_min: [19, 18], precipitation_sum: [0, 0], et0_fao_evapotranspiration: [4, 4] },
      hourly: { time: ["2026-06-01T00:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } });
    assert.deepEqual(order.result.forecast7.map((d) => d.date), ["2026-06-01", "2026-06-02"]);
    assert.equal(order.result.today.date, "2026-06-01");
  });
  it("spray whole hour labels validated, zone/offset disagreement named, hours sorted for next window", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (payload) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
      try { return await ACTIONS.get("spray-window-advisor")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9, horizonHours: 12 }); }
      finally { _resetWeatherFeedForTests(); }
    };
    const ideal2 = { temperature_2m: [70, 70], wind_speed_10m: [5, 5], precipitation: [0, 0], precipitation_probability: [0, 0], relative_humidity_2m: [50, 50] };
    const labels = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      hourly: { time: ["2999-06-01T12:00:99", "2999-06-01T13:00+99:99"], ...ideal2 } });
    assert.equal(labels.result.idealHourCount, 0, JSON.stringify(labels.result.hours));
    assert.ok(labels.result.hours.every((h) => h.rating === "not-computed"));
    const half = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      hourly: { time: ["2999-06-01T12:30"], temperature_2m: [70], wind_speed_10m: [5], precipitation: [0], precipitation_probability: [0], relative_humidity_2m: [50] } });
    assert.equal(half.result.idealHourCount, 0, JSON.stringify(half.result.hours));
    const offset = await mock({ timezone: "America/New_York", utc_offset_seconds: 50400,
      hourly: { time: ["2020-01-01T12:00", "2020-01-01T13:00"], ...ideal2 } });
    assert.equal(offset.result.utcOffsetSeconds, null, JSON.stringify(offset.result));
    assert.match(offset.result.timeBasis, /inconsistent|disagree/i, offset.result.timeBasis);
    const order = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      hourly: { time: ["2999-06-01T13:00", "2999-06-01T12:00"], ...ideal2 } });
    assert.equal(order.result.nextWindow?.start, "2999-06-01T12:00", JSON.stringify(order.result.windows));
    assert.equal(order.result.windows.length, 1);
    assert.deepEqual(order.result.hours.map((h) => h.time), ["2999-06-01T12:00", "2999-06-01T13:00"]);
    const dupForm = await mock({ timezone: "America/New_York", utc_offset_seconds: -14400,
      hourly: { time: ["2999-06-01T12:00", "2999-06-01T12:00:00"], ...ideal2 } });
    assert.equal(dupForm.result.idealHourCount, 1, JSON.stringify(dupForm.result.hours));
  });
  it("residue: lone whitespace telemetry alias not recorded; manual empty lat named, not a silent clear", () => {
    const eq = call("equipment-add", a, { name: "T", lat: 40, lng: -93 }).result.equipment;
    const imp = call("telemetry-import", a, { equipmentId: eq.id, rows: [{ ts: "2026-06-01T00:00:00Z", fuel: " ", speedMph: 5 }] });
    assert.deepEqual(imp.result.sync.aliasConflicts, [], JSON.stringify(imp.result.sync));
    const manual = call("equipment-update-telemetry", a, { id: eq.id, lat: "", fuelLevelPct: 55 });
    assert.equal(manual.result.equipment.fuelLevelPct, 55, JSON.stringify(manual.result));
    assert.equal(manual.result.equipment.lat, 40);
    assert.match(manual.result.coordinateBasis, /empty/i, JSON.stringify(manual.result));
    assert.ok(manual.result.ignoredEmptyFields.includes("lat"), JSON.stringify(manual.result));
  });
});

describe("audit27 pass11 cure11", () => {
  const mockWater = async (payload, params, data) => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
    try { return await ACTIONS.get("waterSchedule")(a, { id: null, data, meta: {} }, params); }
    finally { _resetWeatherFeedForTests(); }
  };
  const f1 = { fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7, lng: -73.9 };
  it("water both-unusable provenance honest; partial-coordinate field named attributed", async () => {
    const both = await mockWater({ timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01"], temperature_2m_max: [80], precipitation_sum: [null] } },
      { daysAhead: 1, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [f1], weatherForecast: [{ date: "2026-06-01", highTemp: 95 }] });
    assert.equal(both.result.fields[0].schedule[0].status, "NOT_COMPUTED");
    assert.doesNotMatch(both.result.forecastProvenance.note, /fetched Open-Meteo row was used for those days instead/);
    assert.match(both.result.forecastProvenance.note, /fetched[^;]*also could not compute|neither/i, both.result.forecastProvenance.note);
    const partial = await mockWater({ timezone: "America/New_York", utc_offset_seconds: -14400,
      daily: { time: ["2026-06-01"], temperature_2m_max: [80], precipitation_sum: [0] } },
      { daysAhead: 1, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [f1, { fieldId: "f2", name: "Y", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7 }], weatherForecast: [] });
    assert.match(partial.result.forecastProvenance.note, /partial/i, partial.result.forecastProvenance.note);
    assert.match(partial.result.forecastProvenance.note, /Y/, partial.result.forecastProvenance.note);
  });
  it("water fetched zone carried, checked vs supplied, disagreement named with fetched zone effective", async () => {
    const r = await mockWater({ timezone: "America/Chicago", utc_offset_seconds: -18000,
      daily: { time: ["2026-06-01"], temperature_2m_max: [80], precipitation_sum: [0] } },
      { daysAhead: 1, fetchForecast: true, timeZone: "America/New_York" },
      { fields: [f1], weatherForecast: [] });
    assert.equal(r.result.forecastProvenance.fetchedTimeZone, "America/Chicago", JSON.stringify(r.result.forecastProvenance));
    assert.match(r.result.forecastProvenance.note + r.result.dateBasis, /Chicago/);
    assert.match(r.result.forecastProvenance.note + r.result.dateBasis, /disagree|mismatch|supplied America\/New_York/i);
    assert.equal(r.result.timeZone, "America/Chicago", JSON.stringify(r.result.timeZone));
  });
  it("weather season-wrong offset nulled on forecast dates; soil basis describes actual as-of; padded zone trimmed", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (payload) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
      try { return await ACTIONS.get("weather-for-field")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9 }); }
      finally { _resetWeatherFeedForTests(); }
    };
    const daily = { time: ["2026-06-01"], temperature_2m_max: [30], temperature_2m_min: [18], precipitation_sum: [0], et0_fao_evapotranspiration: [4] };
    const season = await mock({ timezone: "America/New_York", utc_offset_seconds: -18000, daily,
      hourly: { time: ["2026-06-01T00:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } });
    assert.equal(season.result.utcOffsetSeconds, null, JSON.stringify(season.result));
    assert.match(season.result.timeBasis, /inconsistent|disagree/i, season.result.timeBasis);
    const soil = await mock({ timezone: " America/New_York ", utc_offset_seconds: -14400, daily,
      hourly: { time: ["2026-06-03T05:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } });
    assert.equal(soil.result.timeZone, "America/New_York");
    assert.equal(soil.result.currentSoilMoistureAt, "2026-06-03T05:00");
    assert.doesNotMatch(soil.result.soilMoistureBasis, /midnight of the first forecast day/);
    assert.match(soil.result.soilMoistureBasis, /2026-06-03T05:00/);
  });
  it("spray season-wrong offset nulled; DST spring-forward nonexistent hour not ideal, breaks window, named", async () => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    const mock = async (payload) => {
      _resetWeatherFeedForTests();
      setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
      try { return await ACTIONS.get("spray-window-advisor")(a, { id: null, data: {}, meta: {} }, { lat: 41.7, lng: -73.9, horizonHours: 12 }); }
      finally { _resetWeatherFeedForTests(); }
    };
    const ideal = (n) => ({ temperature_2m: Array(n).fill(70), wind_speed_10m: Array(n).fill(5),
      precipitation: Array(n).fill(0), precipitation_probability: Array(n).fill(0), relative_humidity_2m: Array(n).fill(50) });
    const season = await mock({ timezone: "America/New_York", utc_offset_seconds: -18000,
      hourly: { time: ["2027-06-01T12:00", "2027-06-01T13:00"], ...ideal(2) } });
    assert.equal(season.result.utcOffsetSeconds, null, JSON.stringify(season.result));
    assert.match(season.result.timeBasis, /inconsistent|disagree/i, season.result.timeBasis);
    const gap = await mock({ timezone: "America/New_York", utc_offset_seconds: -18000,
      hourly: { time: ["2027-03-14T01:00", "2027-03-14T02:00", "2027-03-14T03:00"], ...ideal(3) } });
    const gapHour = gap.result.hours.find((h) => h.time === "2027-03-14T02:00");
    assert.equal(gapHour.rating, "not-computed", JSON.stringify(gap.result.hours));
    assert.match(JSON.stringify(gapHour.reasons) + gap.result.windowBasis, /nonexistent|never occurs|spring-forward/i);
    assert.ok(!gap.result.windows.some((w) => w.hours === 3), JSON.stringify(gap.result.windows));
    assert.equal(gap.result.idealHourCount, 2);
  });
});

describe("audit27 pass12 cure12", () => {
  const mockAction = async (action, payload, params, data = {}) => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
    try { return await ACTIONS.get(action)(a, { id: null, data, meta: {} }, params); }
    finally { _resetWeatherFeedForTests(); }
  };
  const f1 = { fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7, lng: -73.9 };
  const water = (offset, dates, daysAhead = dates.length) => mockAction("waterSchedule",
    { timezone: "America/New_York", utc_offset_seconds: offset,
      daily: { time: dates, temperature_2m_max: dates.map(() => 60), precipitation_sum: dates.map(() => 0) } },
    { daysAhead, fetchForecast: true, timeZone: "America/New_York" }, { fields: [f1], weatherForecast: [] });
  it("water offset sampled on actual fetched dates: transition date observes both, never falsely inconsistent", async () => {
    for (const offset of [-18000, -14400]) {
      const r = await water(offset, ["2027-03-14"]);
      assert.equal(r.result.forecastProvenance.fetchedUtcOffsetSeconds, offset, JSON.stringify(r.result.forecastProvenance));
      assert.match(r.result.forecastProvenance.note, /2027-03-14[^;]*transition|transition[^;]*2027-03-14/i, r.result.forecastProvenance.note);
      assert.match(r.result.forecastProvenance.note, /matches part/i, r.result.forecastProvenance.note);
      assert.doesNotMatch(r.result.forecastProvenance.note, /inconsistent/i, r.result.forecastProvenance.note);
    }
    const fall = await water(-14400, ["2027-11-07"]);
    assert.equal(fall.result.forecastProvenance.fetchedUtcOffsetSeconds, -14400, JSON.stringify(fall.result.forecastProvenance));
    assert.match(fall.result.forecastProvenance.note, /transition/i, fall.result.forecastProvenance.note);
    const mixed = await water(-18000, ["2027-03-13", "2027-03-14", "2027-03-15"], 3);
    assert.equal(mixed.result.forecastProvenance.fetchedUtcOffsetSeconds, -18000, JSON.stringify(mixed.result.forecastProvenance));
    assert.match(mixed.result.forecastProvenance.note, /transition[^;]*matches part|matches part/i, mixed.result.forecastProvenance.note);
    const pre = await water(-14400, ["2027-03-13"]);
    assert.equal(pre.result.forecastProvenance.fetchedUtcOffsetSeconds, null, JSON.stringify(pre.result.forecastProvenance));
    assert.match(pre.result.forecastProvenance.note, /inconsistent/i, pre.result.forecastProvenance.note);
    // A fetched row beyond the presented schedule window cannot mask a wrong offset.
    const extra = await water(-14400, ["2027-03-13", "2027-03-14"], 1);
    assert.equal(extra.result.forecastProvenance.fetchedUtcOffsetSeconds, null, JSON.stringify(extra.result.forecastProvenance));
    assert.match(extra.result.forecastProvenance.note, /inconsistent/i, extra.result.forecastProvenance.note);
  });
  it("weather offset sampled on presented forecast7 dates + soil hour; bogus-zone soil unattributed", async () => {
    const wx = (offset, dates, soilAt, zone = "America/New_York") => mockAction("weather-for-field",
      { timezone: zone, utc_offset_seconds: offset,
        daily: { time: dates, temperature_2m_max: dates.map(() => 30), temperature_2m_min: dates.map(() => 18),
          precipitation_sum: dates.map(() => 0), et0_fao_evapotranspiration: dates.map(() => 4) },
        hourly: { time: [soilAt], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } },
      { lat: 41.7, lng: -73.9 });
    for (const offset of [-18000, -14400]) {
      const r = await wx(offset, ["2027-03-14"], "2027-03-14T00:00");
      assert.equal(r.result.utcOffsetSeconds, offset, r.result.timeBasis);
      assert.match(r.result.timeBasis, /2027-03-14[^;]*transition|transition/i, r.result.timeBasis);
      assert.match(r.result.timeBasis, /matches part/i, r.result.timeBasis);
      assert.doesNotMatch(r.result.timeBasis, /inconsistent/i, r.result.timeBasis);
    }
    const soilHour = await wx(-14400, ["2027-03-15"], "2027-03-14T00:00");
    assert.equal(soilHour.result.utcOffsetSeconds, -14400, soilHour.result.timeBasis);
    assert.match(soilHour.result.timeBasis, /transition/i, soilHour.result.timeBasis);
    assert.match(soilHour.result.timeBasis, /matches part/i, soilHour.result.timeBasis);
    const masked = await wx(-18000,
      ["2026-06-01", "2026-06-02", "2026-06-03", "2026-06-04", "2026-06-05", "2026-06-06", "2026-06-07", "2027-01-15"],
      "2026-06-01T00:00");
    assert.equal(masked.result.utcOffsetSeconds, null, masked.result.timeBasis);
    assert.match(masked.result.timeBasis, /inconsistent/i, masked.result.timeBasis);
    const bogus = await wx(-14400, ["2027-03-14"], "2027-03-14T02:00", "Bogus/Zone");
    assert.equal(bogus.result.currentSoilMoisture, null, JSON.stringify(bogus.result));
    assert.equal(bogus.result.currentSoilMoistureAt, null, JSON.stringify(bogus.result));
    assert.match(bogus.result.soilMoistureBasis, /Bogus\/Zone|not a known|unknown zone/i, bogus.result.soilMoistureBasis);
  });
  it("spray offset sampled on actual presented hours: pre-transition, mixed, post-transition, horizon", async () => {
    const ideal = (n) => ({ temperature_2m: Array(n).fill(70), wind_speed_10m: Array(n).fill(5),
      precipitation: Array(n).fill(0), precipitation_probability: Array(n).fill(0), relative_humidity_2m: Array(n).fill(50) });
    const spray = (offset, times) => mockAction("spray-window-advisor",
      { timezone: "America/New_York", utc_offset_seconds: offset, hourly: { time: times, ...ideal(times.length) } },
      { lat: 41.7, lng: -73.9, horizonHours: 12 });
    const pre = await spray(-18000, ["2027-03-14T00:00", "2027-03-14T01:00"]);
    assert.equal(pre.result.utcOffsetSeconds, -18000, pre.result.timeBasis);
    assert.match(pre.result.timeBasis, /2027-03-14[^;]*transition|transition/i, pre.result.timeBasis);
    assert.match(pre.result.timeBasis, /matches every presented/i, pre.result.timeBasis);
    assert.doesNotMatch(pre.result.timeBasis, /inconsistent|matches part/i, pre.result.timeBasis);
    const preWrong = await spray(-14400, ["2027-03-14T00:00", "2027-03-14T01:00"]);
    assert.equal(preWrong.result.utcOffsetSeconds, null, preWrong.result.timeBasis);
    assert.match(preWrong.result.timeBasis, /inconsistent/i, preWrong.result.timeBasis);
    assert.match(preWrong.result.timeBasis, /transition/i, preWrong.result.timeBasis);
    const mixed = await spray(-14400, ["2027-03-14T00:00", "2027-03-14T01:00", "2027-03-14T03:00", "2027-03-14T04:00"]);
    assert.equal(mixed.result.utcOffsetSeconds, -14400, mixed.result.timeBasis);
    assert.match(mixed.result.timeBasis, /transition/i, mixed.result.timeBasis);
    assert.match(mixed.result.timeBasis, /matches part/i, mixed.result.timeBasis);
    const post = await spray(-14400, ["2027-03-14T03:00", "2027-03-14T04:00"]);
    assert.equal(post.result.utcOffsetSeconds, -14400, post.result.timeBasis);
    assert.match(post.result.timeBasis, /transition/i, post.result.timeBasis);
    assert.match(post.result.timeBasis, /matches every presented/i, post.result.timeBasis);
    const horizon = await spray(-18000,
      [...Array.from({ length: 12 }, (_, i) => `2027-06-01T${String(i).padStart(2, "0")}:00`), "2028-01-15T12:00"]);
    assert.equal(horizon.result.utcOffsetSeconds, null, horizon.result.timeBasis);
    assert.match(horizon.result.timeBasis, /inconsistent/i, horizon.result.timeBasis);
  });
  it("spray fall-back windows span real consecutive hours; single repeated occurrence breaks named", async () => {
    const ideal = (n) => ({ temperature_2m: Array(n).fill(70), wind_speed_10m: Array(n).fill(5),
      precipitation: Array(n).fill(0), precipitation_probability: Array(n).fill(0), relative_humidity_2m: Array(n).fill(50) });
    const spray = (times) => mockAction("spray-window-advisor",
      { timezone: "America/New_York", utc_offset_seconds: -18000, hourly: { time: times, ...ideal(times.length) } },
      { lat: 41.7, lng: -73.9, horizonHours: 12 });
    const span = await spray(["2027-11-07T00:00", "2027-11-07T01:00", "2027-11-07T01:00", "2027-11-07T02:00"]);
    assert.equal(span.result.windows.length, 1, JSON.stringify(span.result.windows));
    assert.deepEqual(
      [span.result.windows[0].start, span.result.windows[0].end, span.result.windows[0].hours],
      ["2027-11-07T00:00", "2027-11-07T02:00", 4], JSON.stringify(span.result.windows));
    assert.equal(span.result.nextWindow?.hours, 4, JSON.stringify(span.result.nextWindow));
    assert.match(span.result.windowBasis, /repeated[^;]*fall-back|fall-back[^;]*repeated/i, span.result.windowBasis);
    assert.match(span.result.summary, /4h/, span.result.summary);
    assert.match(span.result.summary, /repeated|fall-back/i, span.result.summary);
    const single = await spray(["2027-11-07T00:00", "2027-11-07T01:00", "2027-11-07T02:00"]);
    assert.ok(!single.result.windows.some((w) => w.hours === 3), JSON.stringify(single.result.windows));
    assert.match(single.result.windowBasis, /repeated|fall-back/i, single.result.windowBasis);
    assert.match(single.result.windowBasis, /ambiguous|missing|break/i, single.result.windowBasis);
    const triple = await spray(["2027-11-07T00:00", "2027-11-07T01:00", "2027-11-07T01:00", "2027-11-07T01:00", "2027-11-07T02:00"]);
    assert.equal(triple.result.hours.filter((h) => h.time === "2027-11-07T01:00").length, 2, JSON.stringify(triple.result.hours));
    assert.equal(triple.result.windows.length, 1, JSON.stringify(triple.result.windows));
    assert.equal(triple.result.windows[0].hours, 4, JSON.stringify(triple.result.windows));
  });
});

describe("audit27 pass13 cure13", () => {
  const mockAction = async (action, payload, params, data = {}) => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
    try { return await ACTIONS.get(action)(a, { id: null, data, meta: {} }, params); }
    finally { _resetWeatherFeedForTests(); }
  };
  const f1 = { fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7, lng: -73.9 };
  const ideal = (n, over = {}) => ({ temperature_2m: Array(n).fill(70), wind_speed_10m: Array(n).fill(5),
    precipitation: Array(n).fill(0), precipitation_probability: Array(n).fill(0), relative_humidity_2m: Array(n).fill(50), ...over });
  const spray = (zone, offset, times, over) => mockAction("spray-window-advisor",
    { timezone: zone, utc_offset_seconds: offset, hourly: { time: times, ...ideal(times.length, over) } },
    { lat: 41.7, lng: -73.9, horizonHours: 12 });
  it("spray partial-hour transition: window duration from real instants, named in summary/basis (fall + spring)", async () => {
    const fall = await spray("Australia/Lord_Howe", 39600,
      ["2027-04-04T00:00", "2027-04-04T01:00", "2027-04-04T02:00"]);
    assert.equal(fall.result.windows.length, 1, JSON.stringify(fall.result.windows));
    assert.equal(fall.result.windows[0].hours, 3.5, JSON.stringify(fall.result.windows));
    assert.equal((Date.parse(fall.result.windows[0].endInstant) - Date.parse(fall.result.windows[0].startInstant)) / 3600e3, 3.5);
    assert.match(fall.result.summary, /3\.5h/, fall.result.summary);
    assert.match(fall.result.summary, /partial|30-minute|30 minute/i, fall.result.summary);
    assert.match(fall.result.windowBasis, /partial/i, fall.result.windowBasis);
    assert.doesNotMatch(fall.result.summary, /for 3h/, fall.result.summary);
    const spring = await spray("Australia/Lord_Howe", 37800,
      ["2027-10-03T00:00", "2027-10-03T01:00", "2027-10-03T03:00", "2027-10-03T04:00"]);
    assert.equal(spring.result.windows.length, 2, JSON.stringify(spring.result.windows));
    assert.equal(spring.result.windows[0].hours, 2.5, JSON.stringify(spring.result.windows));
    assert.equal((Date.parse(spring.result.windows[0].endInstant) - Date.parse(spring.result.windows[0].startInstant)) / 3600e3, 2.5);
    assert.match(spring.result.summary, /2\.5h/, spring.result.summary);
    assert.match(spring.result.summary, /partial|30-minute|30 minute/i, spring.result.summary);
    assert.match(spring.result.windowBasis, /partial/i, spring.result.windowBasis);
    assert.doesNotMatch(spring.result.summary, /for 2h/, spring.result.summary);
  });
  it("spray shuffled repeated rows: occurrence assignment basis named as returned order", async () => {
    const r = await spray("America/New_York", -14400,
      ["2027-11-07T01:00", "2027-11-07T00:00", "2027-11-07T01:00", "2027-11-07T02:00"],
      { wind_speed_10m: [20, 5, 5, 5] });
    assert.match(r.result.windowBasis, /returned order/i, r.result.windowBasis);
    assert.match(r.result.windowBasis, /occurrence/i, r.result.windowBasis);
    assert.doesNotMatch(r.result.windowBasis, /input order never decides/i, r.result.windowBasis);
  });
  it("water zone-impossible fetched date never anchors or computes; skip named", async () => {
    const water = (dates, daysAhead = dates.length) => mockAction("waterSchedule",
      { timezone: "Pacific/Apia", utc_offset_seconds: 50400,
        daily: { time: dates, temperature_2m_max: dates.map(() => 60), precipitation_sum: dates.map(() => 0) } },
      { daysAhead, fetchForecast: true, timeZone: "Pacific/Apia" }, { fields: [f1], weatherForecast: [] });
    const r = await water(["2011-12-30", "2011-12-31"]);
    assert.equal(r.result.startDate, "2011-12-31", JSON.stringify(r.result).slice(0, 800));
    assert.doesNotMatch(r.result.dateBasis, /schedule starts 2011-12-30/, r.result.dateBasis);
    assert.match(r.result.dateBasis + r.result.forecastBasis + r.result.forecastProvenance.note,
      /2011-12-30[^;]*(skipped|never occur)|(skipped|never occur)[^;]*2011-12-30/i,
      r.result.dateBasis + " | " + r.result.forecastBasis + " | " + r.result.forecastProvenance.note);
    const f = r.result.fields[0];
    assert.ok(!f.schedule.some((d) => d.date === "2011-12-30" && d.status !== "NOT_COMPUTED"), JSON.stringify(f.schedule));
    assert.equal(f.computedDays, 1, JSON.stringify(f));
    // Schedule stepping across the skipped date: that day is NOT_COMPUTED, never totalled.
    const across = await water(["2011-12-29", "2011-12-30", "2011-12-31"], 3);
    assert.equal(across.result.startDate, "2011-12-29", JSON.stringify(across.result).slice(0, 500));
    const skippedDay = across.result.fields[0].schedule.find((d) => d.date === "2011-12-30");
    assert.equal(skippedDay.status, "NOT_COMPUTED", JSON.stringify(across.result.fields[0].schedule));
    assert.match(JSON.stringify(skippedDay), /skipped|never occur/i, JSON.stringify(skippedDay));
    assert.equal(across.result.fields[0].computedDays, 2, JSON.stringify(across.result.fields[0]));
    // Caller-supplied start on the skipped date in that zone refuses by name.
    const direct = call("waterSchedule", a, { fields: [f1], daysAhead: 2, startDate: "2011-12-30",
      timeZone: "Pacific/Apia", weatherForecast: [{ date: "2011-12-30", highTemp: 60, precipInches: 0 }] });
    assert.equal(direct.ok, false, JSON.stringify(direct));
    assert.match(JSON.stringify(direct), /skipped|never occur/i, JSON.stringify(direct));
  });
  it("weather skipped date named with no offset returned", async () => {
    const r = await mockAction("weather-for-field",
      { timezone: "Pacific/Apia",
        daily: { time: ["2011-12-30", "2011-12-31"], temperature_2m_max: [30, 30], temperature_2m_min: [18, 18],
          precipitation_sum: [0, 0], et0_fao_evapotranspiration: [4, 4] },
        hourly: { time: ["2011-12-31T00:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } },
      { lat: 41.7, lng: -73.9 });
    assert.match(r.result.timeBasis + r.result.dailyBasis, /2011-12-30[^;]*(skipped|never occur)|(skipped|never occur)[^;]*2011-12-30/i,
      r.result.timeBasis + " | " + r.result.dailyBasis);
  });
});

describe("audit27 pass14 cure14", () => {
  const mockAction = async (action, payload, params, data = {}) => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
    try { return await ACTIONS.get(action)(a, { id: null, data, meta: {} }, params); }
    finally { _resetWeatherFeedForTests(); }
  };
  const f1 = { fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7, lng: -73.9 };
  const ideal = (n) => ({ temperature_2m: Array(n).fill(70), wind_speed_10m: Array(n).fill(5),
    precipitation: Array(n).fill(0), precipitation_probability: Array(n).fill(0), relative_humidity_2m: Array(n).fill(50) });
  const spray = (zone, offset, times) => mockAction("spray-window-advisor",
    { timezone: zone, utc_offset_seconds: offset, hourly: { time: times, ...ideal(times.length) } },
    { lat: 41.7, lng: -73.9, horizonHours: 12 });
  it("spray whole 2-hour fall-back invents no partial-hour transition (Troll)", async () => {
    const r = await spray("Antarctica/Troll", 7200,
      ["2027-10-31T00:00", "2027-10-31T01:00", "2027-10-31T02:00",
       "2027-10-31T01:00", "2027-10-31T02:00", "2027-10-31T03:00"]);
    assert.equal(r.result.windows.length, 1, JSON.stringify(r.result.windows));
    assert.equal(r.result.windows[0].hours, 6, JSON.stringify(r.result.windows));
    assert.equal(r.result.repeatedHourLabels.length, 2, JSON.stringify(r.result.repeatedHourLabels));
    assert.deepEqual(r.result.partialTransitionHourLabels, [], JSON.stringify(r.result.partialTransitionHourLabels));
    assert.deepEqual(r.result.partialTransitionDetails, [], JSON.stringify(r.result.partialTransitionDetails));
    assert.ok(!r.result.windows[0].partialTransitionLabels?.length, JSON.stringify(r.result.windows));
    assert.doesNotMatch(r.result.summary + r.result.windowBasis, /partial-hour/i,
      r.result.summary + " | " + r.result.windowBasis);
  });
  it("spray partial naming derives shift from actual offset change (Chatham/Kathmandu/Norfolk/Pyongyang)", async () => {
    const chatham = await spray("Pacific/Chatham", 45900, ["2027-09-26T02:00", "2027-09-26T04:00"]);
    assert.match(chatham.result.summary + chatham.result.windowBasis, /partial/i,
      chatham.result.summary + " | " + chatham.result.windowBasis);
    assert.deepEqual(chatham.result.partialTransitionDetails,
      [{ label: "2027-09-26T02:00", occurrence: 1, shiftMinutes: 60, bucketMinutes: 60 }],
      JSON.stringify(chatham.result.partialTransitionDetails));
    assert.equal(chatham.result.windows[0].hours,
      (Date.parse(chatham.result.windows[0].endInstant) - Date.parse(chatham.result.windows[0].startInstant)) / 3600e3);
    const kathmandu = await spray("Asia/Kathmandu", 19800,
      ["1985-12-31T22:00", "1985-12-31T23:00", "1986-01-01T00:00", "1986-01-01T01:00"]);
    assert.match(kathmandu.result.windowBasis, /15-minute shift/, kathmandu.result.windowBasis);
    assert.doesNotMatch(kathmandu.result.windowBasis, /45-minute shift/, kathmandu.result.windowBasis);
    assert.equal(kathmandu.result.nonexistentHourCount, 1, JSON.stringify(kathmandu.result.hours));
    assert.deepEqual(kathmandu.result.partialTransitionDetails,
      [{ label: "1985-12-31T23:00", occurrence: 1, shiftMinutes: 15, bucketMinutes: 105 }],
      JSON.stringify(kathmandu.result.partialTransitionDetails));
    assert.equal(kathmandu.result.windows[0].hours, 2.75, JSON.stringify(kathmandu.result.windows));
    const norfolk = await spray("Pacific/Norfolk", 41400,
      ["2015-10-04T00:00", "2015-10-04T01:00", "2015-10-04T02:00", "2015-10-04T03:00"]);
    assert.deepEqual(norfolk.result.partialTransitionDetails,
      [{ label: "2015-10-04T01:00", occurrence: 1, shiftMinutes: 30, bucketMinutes: 90 }],
      JSON.stringify(norfolk.result.partialTransitionDetails));
    assert.equal(norfolk.result.windows[0].hours, 4.5, JSON.stringify(norfolk.result.windows));
    const pyongyang = await spray("Asia/Pyongyang", 30600,
      ["2018-05-04T23:00", "2018-05-05T00:00", "2018-05-05T01:00"]);
    assert.deepEqual(pyongyang.result.partialTransitionDetails,
      [{ label: "2018-05-04T23:00", occurrence: 1, shiftMinutes: 30, bucketMinutes: 30 }],
      JSON.stringify(pyongyang.result.partialTransitionDetails));
    assert.equal(pyongyang.result.windows[0].hours, 2.5, JSON.stringify(pyongyang.result.windows));
  });
  it("weather skipped date is never today and never eats a forecast7 slot", async () => {
    const wx = (dates) => mockAction("weather-for-field",
      { timezone: "Pacific/Apia", utc_offset_seconds: 50400,
        daily: { time: dates, temperature_2m_max: dates.map(() => 30), temperature_2m_min: dates.map(() => 18),
          precipitation_sum: dates.map(() => 0), et0_fao_evapotranspiration: dates.map(() => 4) },
        hourly: { time: ["2011-12-31T00:00"], soil_moisture_0_to_1cm: [0.2], soil_temperature_0cm: [10] } },
      { lat: 41.7, lng: -73.9 });
    const r = await wx(["2011-12-30", "2011-12-31"]);
    assert.equal(r.result.today.date, "2011-12-31", JSON.stringify(r.result.today));
    assert.deepEqual(r.result.forecast7.map((d) => d.date), ["2011-12-31"], JSON.stringify(r.result.forecast7));
    assert.deepEqual(r.result.skippedForecastDays, ["2011-12-30"], JSON.stringify(r.result.skippedForecastDays));
    assert.match(r.result.dailyBasis, /2011-12-30[^;]*(skipped|never occur)/i, r.result.dailyBasis);
    const eight = await wx(["2011-12-29", "2011-12-30", "2011-12-31", "2012-01-01", "2012-01-02",
      "2012-01-03", "2012-01-04", "2012-01-05"]);
    assert.equal(eight.result.forecast7.length, 7, JSON.stringify(eight.result.forecast7));
    assert.ok(!eight.result.forecast7.some((d) => d.date === "2011-12-30"), JSON.stringify(eight.result.forecast7));
    assert.ok(eight.result.forecast7.some((d) => d.date === "2012-01-05"), JSON.stringify(eight.result.forecast7));
    assert.match(eight.result.dailyBasis, /forecast7 presents the first 7[^;]*(occur|field-local)/i, eight.result.dailyBasis);
    const allSkipped = await wx(["2011-12-30"]);
    assert.equal(allSkipped.result.today.date, null, JSON.stringify(allSkipped.result.today));
    assert.equal(allSkipped.result.today.tempMax, null, JSON.stringify(allSkipped.result.today));
    assert.deepEqual(allSkipped.result.forecast7, [], JSON.stringify(allSkipped.result.forecast7));
    assert.deepEqual(allSkipped.result.skippedForecastDays, ["2011-12-30"]);
  });
  it("water daysAhead counts real field-local days across a skipped date", async () => {
    const water = (dates, daysAhead) => mockAction("waterSchedule",
      { timezone: "Pacific/Apia", utc_offset_seconds: 50400,
        daily: { time: dates, temperature_2m_max: dates.map(() => 60), precipitation_sum: dates.map(() => 0) } },
      { daysAhead, fetchForecast: true, timeZone: "Pacific/Apia" }, { fields: [f1], weatherForecast: [] });
    const r = await water(["2011-12-29", "2011-12-31"], 2);
    const f = r.result.fields[0];
    assert.equal(f.computedDays, 2, JSON.stringify(f.schedule));
    assert.deepEqual(f.schedule.map((d) => d.date), ["2011-12-29", "2011-12-30", "2011-12-31"],
      JSON.stringify(f.schedule));
    assert.equal(f.schedule[1].status, "NOT_COMPUTED", JSON.stringify(f.schedule));
    assert.match(JSON.stringify(f.schedule[1]), /skipped|never occur/i, JSON.stringify(f.schedule[1]));
    assert.equal(f.activeDays, 2, JSON.stringify(f));
    assert.match(f.totalsBasis, /daysAhead|real field-local|occur/i, f.totalsBasis);
    assert.match(f.totalsBasis, /2011-12-30|skipped/i, f.totalsBasis);
    const direct = call("waterSchedule", a, { fields: [f1], daysAhead: 2, startDate: "2011-12-29",
      timeZone: "Pacific/Apia",
      weatherForecast: [{ date: "2011-12-29", highTemp: 60, precipInches: 0 },
        { date: "2011-12-31", highTemp: 60, precipInches: 0 }] });
    assert.equal(direct.result.fields[0].computedDays, 2, JSON.stringify(direct.result.fields[0].schedule));
  });
});

describe("audit27 pass15 cure15", () => {
  const mockAction = async (action, payload, params, data = {}) => {
    const { _resetWeatherFeedForTests, setWeatherTransportForTests } = await import("../lib/weather-feed-sources.js");
    _resetWeatherFeedForTests();
    setWeatherTransportForTests(async () => ({ ok: true, json: async () => payload }));
    try { return await ACTIONS.get(action)(a, { id: null, data, meta: {} }, params); }
    finally { _resetWeatherFeedForTests(); }
  };
  const f1 = { fieldId: "f1", name: "X", crop: "corn", soilType: "loam", acreage: 10, lat: 41.7, lng: -73.9 };
  const water = (zone, offset, dates, caller, daysAhead = 2) => mockAction("waterSchedule",
    { timezone: zone, utc_offset_seconds: offset,
      daily: { time: dates, temperature_2m_max: dates.map(() => 60), precipitation_sum: dates.map(() => 0) } },
    { daysAhead, fetchForecast: true, timeZone: zone }, { fields: [f1], weatherForecast: caller });
  const noClaim = (r, day) => {
    const p = r.result.forecastProvenance;
    assert.ok(!p.callerOnlyForecastDays.includes(day), JSON.stringify(p));
    assert.ok(!p.callerSuppliedForecastDays.includes(day), JSON.stringify(p));
    assert.ok(!p.callerRowsNotUsedDays.includes(day), JSON.stringify(p));
    assert.ok(!p.bothUnusableForecastDays.includes(day), JSON.stringify(p));
    assert.ok(!p.callerRowsNotUsedFetchedUsableDays.includes(day), JSON.stringify(p));
    assert.deepEqual(p.callerSkippedForecastDays, [day], JSON.stringify(p));
    assert.match(p.note, new RegExp(`${day}[^;]*(skipped|never occur)`, "i"), p.note);
    assert.match(p.note, /not used or computed/i, p.note);
    assert.doesNotMatch(p.note, new RegExp(`for ${day} are kept`, "i"), p.note);
    assert.doesNotMatch(p.note, new RegExp(`for ${day} took precedence`, "i"), p.note);
  };
  it("water caller row on skipped date (fetched omits skip) is not claimed kept/used", async () => {
    const r = await water("Pacific/Apia", 50400, ["2011-12-29", "2011-12-31"],
      [{ date: "2011-12-30", highTemp: 60, precipInches: 0 }]);
    noClaim(r, "2011-12-30");
    assert.equal(r.result.fields[0].computedDays, 2, JSON.stringify(r.result.fields[0].schedule));
    const skipped = r.result.fields[0].schedule.find((d) => d.date === "2011-12-30");
    assert.equal(skipped.status, "NOT_COMPUTED", JSON.stringify(r.result.fields[0].schedule));
    // Unusable caller row on the skipped date: no not-used claim either.
    const unusable = await water("Pacific/Apia", 50400, ["2011-12-29", "2011-12-31"],
      [{ date: "2011-12-30", highTemp: 60 }]);
    noClaim(unusable, "2011-12-30");
    // Fetched rows containing the skip keep the same exclusion (cure13 shape).
    const fetchedHasSkip = await water("Pacific/Apia", 50400, ["2011-12-29", "2011-12-30", "2011-12-31"],
      [{ date: "2011-12-30", highTemp: 60, precipInches: 0 }]);
    noClaim(fetchedHasSkip, "2011-12-30");
  });
  it("water caller skipped-date exclusion holds in other skip zones; real caller days still claimed", async () => {
    const fakaofo = await water("Pacific/Fakaofo", 46800, ["2011-12-29", "2011-12-31"],
      [{ date: "2011-12-30", highTemp: 60, precipInches: 0 }]);
    noClaim(fakaofo, "2011-12-30");
    const kiritimati = await water("Pacific/Kiritimati", 50400, ["1994-12-30", "1995-01-01"],
      [{ date: "1994-12-31", highTemp: 60, precipInches: 0 }]);
    noClaim(kiritimati, "1994-12-31");
    // A caller row for a real day the fetch did not return is still
    // caller-only/kept, and a real same-day row still takes precedence.
    const real = await water("Pacific/Apia", 50400, ["2011-12-29", "2011-12-31"],
      [{ date: "2012-01-01", highTemp: 60, precipInches: 0 },
       { date: "2011-12-31", highTemp: 61, precipInches: 0 }], 3);
    assert.deepEqual(real.result.forecastProvenance.callerOnlyForecastDays, ["2012-01-01"],
      JSON.stringify(real.result.forecastProvenance));
    assert.deepEqual(real.result.forecastProvenance.callerSuppliedForecastDays, ["2011-12-31"],
      JSON.stringify(real.result.forecastProvenance));
    assert.deepEqual(real.result.forecastProvenance.callerSkippedForecastDays, [],
      JSON.stringify(real.result.forecastProvenance));
  });
});
