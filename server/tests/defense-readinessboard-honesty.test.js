// Defense — Military Operations & Readiness honesty pins.
// Percentages derive only from records present; missing pillars are
// excluded and named; authorized fill only where stated; asset
// readiness unrecorded is null, never a default 100; orders/training
// records transmit nothing; contracts carry source/window/page-sum
// basis or plain unavailable.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerDefenseActions from "../domains/defense.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`defense.${name}`);
  if (!fn) throw new Error(`defense.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
}
before(() => { registerDefenseActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  delete globalThis.__concordLensActions;
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

describe("defense readiness board honesty", () => {
  it("empty board rates nothing and invents no strength", () => {
    const r = call("readiness-board", ctxA);
    assert.equal(r.ok, true);
    assert.equal(r.result.readiness.overallPct, null);
    assert.match(r.result.readiness.overallWords, /No records/);
    assert.deepEqual(r.result.readiness.unratedPillars, ["personnel", "equipment", "training", "logistics"]);
    assert.equal(r.result.counts.personnel, 0);
    assert.match(r.result.safety, /not an official command system/);
    assert.match(r.result.safety, /Do not enter classified/);
  });

  it("pillars reconcile from records; missing pillar excluded; isolation holds", () => {
    call("unit-upsert", ctxA, { name: "TEST Alpha Company", kind: "company", commander: "TEST CPT", authorized: 4, phase: "train" });
    call("personnel-upsert", ctxA, { name: "TEST One", rank: "SGT", role: "11B Infantry", unit: "TEST Alpha Company", availability: "available" });
    call("personnel-upsert", ctxA, { name: "TEST Two", rank: "SPC", role: "11B Infantry", unit: "TEST Alpha Company", availability: "available" });
    call("personnel-upsert", ctxA, { name: "TEST Three", rank: "PFC", role: "68W Combat Medic", unit: "TEST Alpha Company", availability: "leave" });
    call("personnel-upsert", ctxA, { name: "TEST Four", rank: "PV2", role: "11B Infantry", unit: "", availability: "available" });
    call("asset-upsert", ctxA, { designation: "TEST Vehicle 1", type: "vehicle", status: "operational", readiness: 90, assignedUnit: "TEST Alpha Company" });
    call("asset-upsert", ctxA, { designation: "TEST Comms 1", type: "comms", status: "maintenance", assignedUnit: "TEST Alpha Company" });
    call("asset-upsert", ctxA, { designation: "TEST Old Vessel", type: "vessel", status: "decommissioned", readiness: 10 });
    call("training-upsert", ctxA, { title: "TEST Range", unit: "TEST Alpha Company", kind: "range", date: "2026-12-28", status: "complete" });
    call("training-upsert", ctxA, { title: "TEST Field", unit: "TEST Alpha Company", kind: "field_exercise", date: "2026-12-30", status: "scheduled" });
    call("training-upsert", ctxA, { title: "TEST Cancelled", kind: "classroom", status: "cancelled" });
    const s1 = call("supply-request", ctxA, { item: "TEST Rations", quantity: 10, category: "rations" }).result.request;
    // Lens 30 contract: supply advances one confirmed step at a time.
    call("supply-advance", ctxA, { id: s1.id });
    call("supply-advance", ctxA, { id: s1.id });
    call("supply-advance", ctxA, { id: s1.id });
    call("supply-request", ctxA, { item: "TEST Fuel", quantity: 5, category: "fuel" });
    const s3 = call("supply-request", ctxA, { item: "TEST Parts", quantity: 2, category: "parts" }).result.request;
    call("supply-advance", ctxA, { id: s3.id, status: "cancelled" });

    const b = call("readiness-board", ctxA).result;
    assert.equal(b.readiness.pillars.personnel.pct, 75); // 3 available / 4 records
    assert.equal(b.readiness.pillars.equipment.pct, 50); // 1 operational / 2 in-service
    assert.equal(b.readiness.pillars.training.pct, 50); // 1 complete / 2 counted
    assert.equal(b.readiness.pillars.logistics.pct, 50); // 1 delivered / (1+1 open)
    assert.equal(b.readiness.overallPct, 56);
    assert.equal(b.readiness.overallWords, "Stretched");
    assert.equal(b.readiness.meanAssetReadiness, 90);
    assert.equal(b.readiness.assetReadinessMissing, 1);
    assert.equal(b.units[0].assignedPersonnel, 3);
    assert.equal(b.units[0].fillPct, 75); // 3 assigned / 4 authorized
    assert.equal(b.counts.unassignedPersonnel, 1);
    assert.equal(b.counts.authorizedTotal, 4);
    const other = call("readiness-board", ctxB).result;
    assert.equal(other.counts.personnel, 0);
    assert.equal(other.readiness.overallPct, null);
  });

  it("asset readiness unrecorded is null; rollup unknown, never default 100", () => {
    const a = call("asset-upsert", ctxA, { designation: "TEST Unrated", type: "sensor", status: "operational" }).result.asset;
    assert.equal(a.readiness, null);
    const roll = call("asset-rollup", ctxA).result;
    assert.equal(roll.fleetReadiness, null);
    assert.equal(roll.meanReadiness, null);
    assert.equal(roll.rollupStatus, "unknown");
    assert.equal(roll.readinessMissing, 1);
    assert.equal(roll.availabilityPct, 100); // status basis still derives
    call("asset-upsert", ctxA, { id: a.id, designation: "TEST Unrated", readiness: 40 });
    const roll2 = call("asset-rollup", ctxA).result;
    assert.equal(roll2.fleetReadiness, 40);
    assert.equal(roll2.lowReadiness.length, 1);
  });

  it("unit authorized blank stays unknown; training date validated; order ack transmits nothing", () => {
    const u = call("unit-upsert", ctxA, { name: "TEST Bravo", kind: "company" }).result.unit;
    assert.equal(u.authorized, null);
    const b = call("readiness-board", ctxA).result;
    assert.equal(b.units[0].fillPct, null);
    assert.equal(call("training-upsert", ctxA, { title: "TEST Bad Date", date: "28 Dec" }).ok, false);
    const o = call("order-upsert", ctxA, { title: "TEST FRAGO 01", kind: "FRAGO", issuedBy: "TEST S-3", body: "TEST body" });
    assert.match(o.result.note, /transmits nothing/);
    const ack = call("order-ack", ctxA, { id: o.result.order.id, note: "TEST ack" });
    assert.equal(ack.result.order.acknowledged, true);
    assert.match(ack.result.note, /nothing was transmitted/);
    const ack2 = call("order-ack", ctxA, { id: o.result.order.id, note: "second" });
    assert.equal(ack2.result.order.ackNote, "TEST ack"); // first ack stands
  });

  it("threat source is recorded; board safety boundary stands", () => {
    const t = call("threat-add", ctxA, { name: "TEST Watch Item", severity: "high", region: "TEST Region", source: "TEST S-2 report 2026-12-24" }).result.threat;
    assert.equal(t.source, "TEST S-2 report 2026-12-24");
    const b = call("readiness-board", ctxA).result;
    assert.equal(b.threats[0].source, "TEST S-2 report 2026-12-24");
    assert.equal(b.threatBySeverity.high, 1);
    assert.match(b.basis, /not an official readiness determination/);
  });

  it("export/import dedupes with provenance; wrong kind refused", () => {
    call("unit-upsert", ctxA, { name: "TEST Alpha", authorized: 10 });
    call("personnel-upsert", ctxA, { name: "TEST One", unit: "TEST Alpha", availability: "available" });
    const exp = call("readiness-export", ctxA).result.export;
    assert.equal(exp.kind, "concord-defense-readiness-board");
    assert.match(exp.provenance, /not an official command record/);
    assert.equal(exp.records.units.length, 1);
    const imp = call("readiness-import", ctxA, { export: exp });
    assert.equal(imp.result.totalAdded, 0);
    assert.match(imp.result.note, /deduped/);
    const impB = call("readiness-import", ctxB, { export: exp });
    assert.equal(impB.result.totalAdded, 2);
    assert.equal(call("readiness-import", ctxA, { export: { kind: "nope", records: {} } }).ok, false);
  });

  it("calendar training refuses dateless record and dedupes with planning-aid text", async () => {
    const noDate = call("training-upsert", ctxA, { title: "TEST Undated" }).result.training;
    const refused = await call("readiness-calendar-training", ctxA, { trainingId: noDate.id });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /no date is invented/);
    const dated = call("training-upsert", ctxA, { title: "TEST Range Day", unit: "TEST Alpha", kind: "range", date: "2026-12-28", status: "scheduled" }).result.training;
    let calls = 0; let seen = null;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async (_ctx, _art, params) => {
      calls++; seen = params;
      return { ok: true, result: { event: { id: "evt_test_1", title: params.title } } };
    }]]);
    const sent = await call("readiness-calendar-training", ctxA, { trainingId: dated.id });
    assert.equal(sent.ok, true);
    assert.equal(seen.title, "Training: TEST Range Day");
    assert.match(seen.description, /not an official command system/);
    const again = await call("readiness-calendar-training", ctxA, { trainingId: dated.id });
    assert.equal(again.result.deduped, true);
    assert.equal(calls, 1);
  });

  it("explicit blanks clear recorded values; edit parity preserves provenance", () => {
    const asset = call("asset-upsert", ctxA, {
      designation: "TEST Clearable Vehicle", type: "vehicle", status: "operational",
      readiness: 88, lat: 41.71, lon: -73.91,
    }).result.asset;
    const cleared = call("asset-upsert", ctxA, {
      id: asset.id, designation: asset.designation, readiness: null, lat: null, lon: null,
    }).result.asset;
    assert.equal(cleared.readiness, null);
    assert.equal(cleared.lat, null);
    assert.equal(cleared.lon, null);
    const retained = call("asset-upsert", ctxA, {
      id: asset.id, designation: asset.designation, readiness: 70, lat: 41.72, lon: -73.92,
    }).result.asset;
    const omitted = call("asset-upsert", ctxA, { id: asset.id, designation: asset.designation }).result.asset;
    assert.equal(omitted.readiness, retained.readiness);
    assert.equal(omitted.lat, retained.lat);

    const threat = call("threat-add", ctxA, {
      name: "TEST Editable Watch", category: "route", severity: "high",
      region: "TEST Area", source: "TEST source", lat: 41.72, lon: -73.92,
    }).result.threat;
    const editedThreat = call("threat-update", ctxA, {
      id: threat.id, name: "TEST Edited Watch", category: "weather", severity: "medium",
      region: "TEST New Area", source: "TEST updated source", note: "TEST note", lat: null, lon: null,
    }).result.threat;
    assert.equal(editedThreat.name, "TEST Edited Watch");
    assert.equal(editedThreat.source, "TEST updated source");
    assert.equal(editedThreat.lat, null);
    assert.equal(call("threat-update", ctxA, { id: threat.id, lat: 999 }).ok, false);

    const first = call("mission-task-add", ctxA, { name: "TEST First", owner: "TEST Alpha" }).result.task;
    const second = call("mission-task-add", ctxA, { name: "TEST Second" }).result.task;
    // Lens 30 contract: self/unknown dependencies refuse plainly.
    assert.equal(call("mission-task-update", ctxA, { id: second.id, dependsOn: [first.id, second.id, "missing"] }).ok, false);
    const editedTask = call("mission-task-update", ctxA, {
      id: second.id, name: "TEST Second Edited", phase: "decisive", owner: "TEST Bravo",
      durationHours: 3, startOffset: 2, dependsOn: [first.id],
    }).result.task;
    assert.equal(editedTask.owner, "TEST Bravo");
    assert.deepEqual(editedTask.dependsOn, [first.id]);

    const supply = call("supply-request", ctxA, {
      item: "TEST Water", quantity: 2, category: "rations", destination: "TEST Alpha", requestedBy: "TEST S-4",
    }).result.request;
    const editedSupply = call("supply-update", ctxA, {
      id: supply.id, item: "TEST Water Cases", quantity: 4, category: "equipment",
      priority: "urgent", destination: "TEST Bravo", requestedBy: "TEST First Sergeant",
    }).result.request;
    assert.equal(editedSupply.requestedBy, "TEST First Sergeant");
    assert.equal(editedSupply.quantity, 4);

    const comms = call("comms-post", ctxA, {
      channel: "TEST Net", body: "TEST check", sender: "TEST S-3", classification: "unclassified",
    }).result.message;
    const editedComms = call("comms-update", ctxA, {
      id: comms.id, channel: "TEST BN Net", body: "TEST updated check", sender: "TEST S-2", precedence: "priority",
    }).result.message;
    assert.equal(editedComms.channel, "TEST BN Net");
    assert.equal(editedComms.sender, "TEST S-2");
    assert.equal(editedComms.classification, "unclassified");

    const marker = call("cop-add", ctxA, {
      kind: "operation", label: "TEST Assembly", lat: 41.7, lon: -73.9, affiliation: "unknown",
    }).result.marker;
    const editedMarker = call("cop-update", ctxA, {
      id: marker.id, kind: "asset", label: "TEST Assembly Edited", lat: 41.71, lon: -73.91,
      affiliation: "friendly", note: "TEST moved by record edit",
    }).result.marker;
    assert.equal(editedMarker.kind, "asset");
    assert.equal(editedMarker.label, "TEST Assembly Edited");

    call("unit-upsert", ctxA, { name: "TEST Zulu Headquarters", kind: "headquarters" });
    call("unit-upsert", ctxA, { name: "TEST Alpha Company", kind: "company", parentName: "TEST Zulu Headquarters" });
    const orderedUnits = call("readiness-board", ctxA).result.units.map((u) => u.name);
    assert.deepEqual(orderedUnits, ["TEST Zulu Headquarters", "TEST Alpha Company"]);

    const cop = call("cop-map", ctxA).result;
    const derived = cop.markers.filter((m) => m.id === asset.id || m.id === threat.id);
    assert.ok(derived.every((m) => m.affiliation === "unknown"));
  });

  it("contracts carry source/window/page-sum basis; failure is plain", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        results: [{ "Award ID": "TEST-AWARD-1", "Recipient Name": "TEST Recipient", "Award Amount": 1000, "Awarding Agency": "Department of Defense", Description: "TEST award" }],
        page_metadata: { total: 3 },
      }),
    });
    const r = await call("usaspending-dod-contracts", ctxA, { keyword: "TEST", limit: 5 });
    assert.equal(r.ok, true);
    assert.match(r.result.source, /USAspending\.gov/);
    assert.ok(r.result.fetchedAt);
    assert.ok(r.result.searchWindow.start_date);
    assert.match(r.result.totalAmountBasis, /this returned page only/);
    assert.equal(r.result.results[0].awardId, "TEST-AWARD-1");
    globalThis.fetch = async () => { throw new Error("getaddrinfo ENOTFOUND api.usaspending.gov secret-host"); };
    const fail = await call("usaspending-dod-contracts", ctxA, { keyword: "TEST" });
    assert.equal(fail.ok, false);
    assert.equal(fail.error, "USAspending unavailable");
  });
});

describe("defense overall readiness needs more than one pillar", () => {
  it("one vehicle alone reads partial, not 100% overall", () => {
    const ctx = { actor: { userId: "def-one" }, userId: "def-one" };
    call("asset-upsert", ctx, { designation: "TEST Truck", type: "vehicle", status: "operational", readiness: 100 });
    const b = call("readiness-board", ctx).result;
    assert.equal(b.readiness.pillars.equipment.pct, 100);
    assert.equal(b.readiness.overallPct, null);
    assert.equal(b.readiness.overallWords, "Partial: 1 of 4 rated");
  });
  it("two pillars give a figure that says it is partial; 100% reads Ready", () => {
    const ctx = { actor: { userId: "def-two" }, userId: "def-two" };
    call("asset-upsert", ctx, { designation: "TEST Truck", type: "vehicle", status: "operational", readiness: 100 });
    call("personnel-upsert", ctx, { name: "TEST Pat", rank: "SGT", role: "11B Infantry", availability: "available" });
    const b = call("readiness-board", ctx).result;
    assert.equal(b.readiness.overallPct, 100);
    assert.equal(b.readiness.overallWords, "Ready (partial: 2 of 4 rated)");
  });
});

