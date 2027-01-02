// Kneeboard Chart honesty pins — a route line exists only for a saved
// plan with sourced coordinates, drafts draw nothing, filing records
// are rehearsals that never claim ATC filing, certificate numbers
// never leave in board/export, watched flights claim no position
// without a source, W&B missing limits can never pass, logbook
// deletion rolls Hobbs back, counts reconcile/isolation/anon empty,
// export/import dedupes, Calendar departure transfer dedupes and
// refuses to invent a departure.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAviationActions from "../domains/aviation.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  assert.equal(domain, "aviation");
  ACTIONS.set(name, fn);
}
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`aviation.${name} not registered`);
  return fn(ctx, { id: null, domain: "aviation", type: "domain_action", data: input, meta: {} }, input);
}
before(() => registerAviationActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  // No network: airport coordinate lookups fail, plans save with null
  // distance/coords rather than invented geography.
  globalThis.fetch = async () => { throw new Error("network disabled in test"); };
  delete globalThis.__concordLensActions;
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const ctxAnon = { actor: { userId: "anon" }, userId: "anon" };

async function seedAircraft(ctx, over = {}) {
  const r = call("aircraft-add", ctx, { tail: "NTEST1", make: "Cessna", model: "172S", cruiseKts: 110, fuelBurnGph: 8.5, fuelCapacityGal: 53, maxTakeoffWeightLbs: 2550, emptyWeightLbs: 1663, hobbsHours: 100, ...over });
  assert.equal(r.ok, true);
  return r.result.aircraft;
}

describe("kneeboard board — counts, isolation, anon", () => {
  it("counts reconcile with listed records; other user and anon see none of them", async () => {
    const ac = await seedAircraft(ctxA);
    await call("plan-create", ctxA, { from: "KPOU", to: "KALB", altitude: 5500, tas: 110, aircraftId: ac.id });
    await call("plan-create", ctxA, { from: "KPOU", to: "KSWF", status: "draft" });
    call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-20", from: "KPOU", to: "KALB", totalHours: 1.5, pic: 1.5, night: 0.5, dayLandings: 2, nightLandings: 1 });
    const b = call("kneeboard-board", ctxA).result;
    assert.equal(b.counts.plans, 2);
    assert.equal(b.counts.savedPlans, 1);
    assert.equal(b.counts.draftPlans, 1);
    assert.equal(b.counts.aircraft, 1);
    assert.equal(b.counts.logbookEntries, 1);
    assert.equal(b.counts.totalHours, 1.5);
    assert.equal(b.totals.pic, 1.5);
    assert.match(b.totals.overlapNote, /never summed/i);
    assert.match(b.basis, /domain records only/i);
    assert.match(b.safety, /Not filed with ATC/i);
    const other = call("kneeboard-board", ctxB).result;
    assert.equal(other.counts.plans, 0);
    assert.equal(other.counts.aircraft, 0);
    const anon = call("kneeboard-board", ctxAnon).result;
    assert.equal(anon.counts.plans, 0);
    assert.equal(anon.routeLines.length, 0);
  });

  it("draft plans and unsourced saved plans draw no route line; missing inputs named, altitude not invented", async () => {
    const saved = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB" })).result.plan;
    assert.equal(saved.status, "saved");
    assert.equal(saved.altitude, null, "no invented 7500 ft cruise altitude");
    assert.ok(saved.missingInputs.includes("altitude"));
    assert.ok(saved.missingInputs.includes("tas"));
    assert.equal(saved.distance_nm, null, "no sourced coords in test => no distance");
    assert.equal(saved.fromCoords, null);
    const draft = (await call("plan-create", ctxA, { from: "KPOU", to: "KSWF", status: "draft", altitude: 3500 })).result.plan;
    let b = call("kneeboard-board", ctxA).result;
    assert.equal(b.routeLines.length, 0, "draft + unsourced saved plan draw nothing");
    assert.equal(b.counts.savedPlansWithoutCoords, 1);
    // Simulate sourced coords arriving on the saved plan only.
    const state = globalThis._concordSTATE.aviationLens;
    const stored = state.plans.get("user_a").get(saved.id);
    stored.fromCoords = { lat: 41.626, lng: -73.884 };
    stored.toCoords = { lat: 42.748, lng: -73.802 };
    stored.coordSource = "OurAirports (CC0) fallback";
    const storedDraft = state.plans.get("user_a").get(draft.id);
    storedDraft.fromCoords = { lat: 41.626, lng: -73.884 };
    storedDraft.toCoords = { lat: 41.504, lng: -74.105 };
    b = call("kneeboard-board", ctxA).result;
    assert.equal(b.routeLines.length, 1, "only the saved plan draws, even though the draft has coords");
    assert.equal(b.routeLines[0].planId, saved.id);
    assert.match(b.routeLines[0].coordSource, /OurAirports/);
    // Back to draft removes the line.
    call("plan-set-status", ctxA, { id: saved.id, status: "draft" });
    b = call("kneeboard-board", ctxA).result;
    assert.equal(b.routeLines.length, 0);
  });
});

describe("kneeboard honesty — filing, currency, watchlist, W&B", () => {
  it("filing record is relabelled rehearsal, never ATC-filed; pilot name and certificate number stay out of board/export", async () => {
    const plan = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", altitude: 5500 })).result.plan;
    const f = call("plan-file", ctxA, { planId: plan.id, departureTime: "2026-12-25T15:00:00Z", pilotName: "TEST Pilot", flightRules: "VFR", soulsOnBoard: 1 });
    assert.equal(f.ok, true);
    call("currency-event-add", ctxA, { kind: "medical_third_class", date: "2026-06-01", certificateNumber: "SECRET-CERT-123" });
    const b = call("kneeboard-board", ctxA).result;
    assert.equal(b.filings.length, 1);
    assert.match(b.filings[0].statusWords, /NOT filed with ATC/);
    assert.match(b.filings[0].statusWords, /rehearsal/i);
    assert.equal(b.filings[0].pilotName, undefined);
    const boardJson = JSON.stringify(b);
    assert.ok(!boardJson.includes("SECRET-CERT-123"), "certificate number never in board");
    assert.ok(!boardJson.includes("TEST Pilot"), "pilot name never in board filings");
    const exp = call("kneeboard-export", ctxA).result.export;
    const expJson = JSON.stringify(exp);
    assert.ok(!expJson.includes("SECRET-CERT-123"));
    assert.ok(!expJson.includes("TEST Pilot"));
    assert.equal(exp.records.filings, undefined, "filing rehearsals excluded from export");
    assert.match(exp.provenance, /excluded/i);
  });

  it("currency is a labelled simplified model derived from records; no record reads as no record", async () => {
    const ac = await seedAircraft(ctxA);
    let b = call("kneeboard-board", ctxA).result;
    assert.equal(b.currency.flightReview.state, "no record");
    assert.equal(b.currency.medical.state, "no record");
    assert.match(b.currency.basis, /not a legal currency determination/i);
    const recent = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
    call("currency-event-add", ctxA, { kind: "flight_review", date: recent });
    call("logbook-add", ctxA, { aircraftId: ac.id, date: recent, from: "KPOU", to: "KPOU", totalHours: 1, dayLandings: 3, nightLandings: 0 });
    b = call("kneeboard-board", ctxA).result;
    assert.equal(b.currency.flightReview.state, "within the simplified window");
    assert.equal(b.currency.passenger90.dayLandings, 3);
    assert.match(b.currency.passenger90.dayState, /3\+ day landings/);
    assert.match(b.currency.passenger90.nightState, /0 of 3/);
  });

  it("watched flight claims no position without a source", () => {
    call("live-flights-watch", ctxA, { ident: "TEST123" });
    const b = call("kneeboard-board", ctxA).result;
    assert.equal(b.watched.length, 1);
    assert.equal(b.watched[0].positionKnown, false);
    assert.match(b.watched[0].positionWords, /not live tracking/i);
  });

  it("W&B: missing limits cannot pass; over-gross and out-of-envelope flagged; arithmetic reconciles", () => {
    const noLimits = call("validate-wb", ctxA, {
      aircraft: { emptyWeight: 1663, emptyArm: 39.5 },
      loading: [{ station: "Pilot", weight: 180, arm: 37 }],
    }).result;
    assert.equal(noLimits.canCheck, false);
    assert.equal(noLimits.withinEnvelope, null);
    assert.match(noLimits.message, /Cannot check limits/);
    assert.ok(!/Within limits/.test(noLimits.message));
    const over = call("validate-wb", ctxA, {
      aircraft: { emptyWeight: 1663, emptyArm: 39.5, maxGrossWeight: 2550, cgEnvelope: { fwd: 35, aft: 47.3 } },
      loading: [{ station: "Cargo", weight: 1200, arm: 95 }],
    }).result;
    assert.equal(over.grossWeight, 2863);
    assert.equal(over.withinEnvelope, false);
    assert.ok(over.issues.some((i) => i.kind === "over-gross"));
    const okLoad = call("validate-wb", ctxA, {
      aircraft: { emptyWeight: 1663, emptyArm: 39.5, maxGrossWeight: 2550, cgEnvelope: { fwd: 35, aft: 47.3 } },
      loading: [{ station: "Pilot", weight: 180, arm: 37 }, { station: "Fuel", weight: 240, arm: 48 }],
    }).result;
    assert.equal(okLoad.grossWeight, 2083);
    // moment 1663*39.5 + 180*37 + 240*48 = 65688.5+6660+11520=83868.5; cg=40.26
    assert.equal(okLoad.cg, 40.26);
    assert.equal(okLoad.withinEnvelope, true);
    assert.match(okLoad.message, /checked against this aircraft's recorded limits/);
  });

  it("logbook deletion rolls Hobbs back by the recorded hours", async () => {
    const ac = await seedAircraft(ctxA);
    const entry = call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-20", from: "KPOU", to: "KALB", totalHours: 2.5 }).result.entry;
    let b = call("kneeboard-board", ctxA).result;
    assert.equal(b.aircraft[0].hobbsHours, 102.5);
    call("logbook-delete", ctxA, { id: entry.id });
    b = call("kneeboard-board", ctxA).result;
    assert.equal(b.aircraft[0].hobbsHours, 100);
    assert.equal(b.counts.logbookEntries, 0);
  });
});

describe("kneeboard export/import + calendar", () => {
  it("export/import dedupes by id and preserves provenance fields", async () => {
    const ac = await seedAircraft(ctxA);
    await call("plan-create", ctxA, { from: "KPOU", to: "KALB", altitude: 5500, tas: 110, aircraftId: ac.id, departureAt: new Date(Date.now() + 86400000).toISOString() });
    call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-20", from: "KPOU", to: "KALB", totalHours: 1.5, remarks: "TEST flight" });
    const exp = call("kneeboard-export", ctxA).result.export;
    assert.equal(exp.kind, "concord-aviation-kneeboard");
    const first = call("kneeboard-import", ctxB, { export: exp }).result;
    assert.ok(first.totalAdded >= 3);
    const second = call("kneeboard-import", ctxB, { export: exp }).result;
    assert.equal(second.totalAdded, 0, "second import dedupes completely");
    assert.match(second.note, /deduped/i);
    const bB = call("kneeboard-board", ctxB).result;
    assert.equal(bB.counts.plans, 1);
    assert.equal(bB.counts.aircraft, 1);
    assert.equal(bB.logbook[0].remarks, "TEST flight");
    const bad = call("kneeboard-import", ctxB, { export: { kind: "nope", records: {} } });
    assert.equal(bad.ok, false);
  });

  it("calendar transfer refuses without departure, then dedupes on second send", async () => {
    const noDep = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", altitude: 5500 })).result.plan;
    const refused = await call("kneeboard-calendar-plan", ctxA, { planId: noDep.id });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /no departure/i);
    const plan = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", altitude: 5500, tas: 110, departureAt: new Date(Date.now() + 86400000).toISOString() })).result.plan;
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async (_ctx, _art, params) => {
      created++;
      assert.match(params.title, /Flight KPOU/);
      assert.match(params.description, /not filed with ATC/i);
      return { ok: true, result: { event: { id: "evt_test_1", title: params.title } } };
    }]]);
    const first = await call("kneeboard-calendar-plan", ctxA, { planId: plan.id });
    assert.equal(first.ok, true);
    assert.equal(first.result.deduped, false);
    const second = await call("kneeboard-calendar-plan", ctxA, { planId: plan.id });
    assert.equal(second.result.deduped, true);
    assert.equal(created, 1, "second send created nothing");
  });
});

describe("briefing dates a METAR by when it was observed", () => {
  it("passes obsTime through as observedTime, and refuses one far in the future", async () => {
    const obs = Math.round(Date.now() / 1000) - 7 * 60;
    const future = Math.round(Date.now() / 1000) + 3 * 3600;
    globalThis.fetch = async (url) => ({
      ok: true, status: 200,
      json: async () => (String(url).includes("/metar") ? [
        { icaoId: "KPOU", rawOb: "KPOU 010351Z 00000KT 10SM CLR M02/M06 A3012", reportTime: new Date(Math.ceil(Date.now() / 3600000) * 3600000).toISOString(), obsTime: obs, fltCat: "VFR" },
        { icaoId: "KALB", rawOb: "KALB 010352Z 27005KT 10SM CLR M03/M08 A3010", obsTime: future, fltCat: "VFR" },
      ] : []),
      text: async () => "[]",
    });
    const r = await call("briefing-graphical", { actor: { userId: "av-obs" }, userId: "av-obs" }, { icaos: ["KPOU", "KALB"] });
    assert.equal(r.ok, true, r.error);
    const byId = Object.fromEntries(r.result.metars.map((m) => [m.icaoId, m]));
    assert.equal(byId.KPOU.observedTime, obs);
    assert.equal(byId.KALB.observedTime, null, "an observation hours ahead of the clock is not trusted");
  });
});
