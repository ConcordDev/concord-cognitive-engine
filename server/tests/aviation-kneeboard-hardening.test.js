// Kneeboard Chart hardening pins — strict no-coercion inputs, invalid
// enums/dates refuse instead of inventing defaults, certificate
// numbers never stored/returned, import is an allowlist projection
// that strips unearned provenance and dedupes exact records,
// Calendar sends claim before awaiting and cancel on delete/draft,
// external-source absence never reads as empty sky.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAviationActions from "../domains/aviation.js";

const ACTIONS = new Map();
function register(domain, name, fn) { assert.equal(domain, "aviation"); ACTIONS.set(name, fn); }
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`aviation.${name} not registered`);
  return fn(ctx, { id: null, domain: "aviation", type: "domain_action", data: input, meta: {} }, input);
}
before(() => registerAviationActions(register));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in test"); };
  delete globalThis.__concordLensActions;
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const ctxAnon = { actor: { userId: "anon" }, userId: "anon" };
function seedAircraft(ctx = ctxA, over = {}) {
  const r = call("aircraft-add", ctx, { tail: "NTEST1", make: "Cessna", model: "172S", cruiseKts: 110, fuelBurnGph: 8.5, fuelCapacityGal: 53, hobbsHours: 100, ...over });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.aircraft;
}

describe("strict inputs — no invented defaults", () => {
  it("invalid enums/status/dates refuse; absent dates never become today", async () => {
    const ac = seedAircraft();
    assert.equal(call("aircraft-add", ctxA, { tail: "N2", make: "C", model: "172", kind: "bogus" }).ok, false);
    assert.equal(call("aircraft-add", ctxA, { tail: "N3", make: "C", model: "172" }).result.aircraft.kind, null);
    assert.equal(call("aircraft-add", ctxA, { tail: "N4", make: "C", model: "172" }).result.aircraft.hobbsHours, null);
    assert.equal((await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "bogus" })).ok, false);
    assert.equal((await call("plan-create", ctxA, { from: "KPOU", to: "KPOU" })).ok, false);
    assert.equal((await call("plan-create", ctxA, { from: "KPOU", to: "KALB", fuelGallons: -5 })).ok, false);
    assert.equal((await call("plan-create", ctxA, { from: "KPOU", to: "KALB", aircraftId: "ghost" })).ok, false);
    assert.equal(call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1, pic: 100 }).ok, false);
    assert.equal(call("logbook-add", ctxA, { aircraftId: "ghost", date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1 }).ok, false);
    assert.equal(call("logbook-add", ctxA, { aircraftId: ac.id, date: "2999-01-01", from: "KPOU", to: "KALB", totalHours: 1, dayLandings: 3 }).ok, false);
    assert.equal(call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-02-30", from: "KPOU", to: "KALB", totalHours: 1 }).ok, false);
    assert.equal(call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: true }).ok, false);
    assert.equal(call("currency-event-add", ctxA, { kind: "ipc" }).ok, false);
    assert.equal(call("currency-event-add", ctxA, { kind: "flight_review", date: "2999-01-01" }).ok, false);
    assert.equal(call("endorsement-add", ctxA, { kind: "complex", cfiName: "CFI" }).ok, false);
    assert.equal(call("rating-add", ctxA, { kind: "private_pilot" }).ok, false);
    assert.equal(call("live-flights-watch", ctxAnon, { ident: "ANON1" }).ok, false);
  });

  it("W&B inverted envelope / negative arm / missing station arm refuse; within-limits still passes", () => {
    assert.equal(call("validate-wb", ctxA, { aircraft: { emptyWeight: 1663, emptyArm: 39, maxGrossWeight: 2550, cgEnvelope: { fwd: 47, aft: 35 } }, loading: [] }).ok, false);
    assert.equal(call("validate-wb", ctxA, { emptyWeight: 1663, emptyArm: 39, pilotWeight: 180, pilotArm: -40, maxGross: 2550, fwdCGLimit: 35, aftCGLimit: 47 }).ok, false);
    assert.equal(call("validate-wb", ctxA, { emptyWeight: 1663, emptyArm: 39, pilotWeight: 180, maxGross: 2550, fwdCGLimit: 35, aftCGLimit: 47 }).ok, false);
    const ok = call("validate-wb", ctxA, { emptyWeight: 1663, emptyArm: 39, pilotWeight: 180, pilotArm: 37, fuelWeight: 240, fuelArm: 48, maxGross: 2550, fwdCGLimit: 35, aftCGLimit: 47 });
    assert.equal(ok.result.withinEnvelope, true);
  });

  it("perf/fuel/track ranges refuse; reserve >= capacity is NOT_COMPUTED, never zero stops", () => {
    const ac = seedAircraft();
    assert.equal(call("perf-takeoff", ctxA, { pressureAlt: 0, oat: 15, weight: 2400, headwind: -500 }).ok, false);
    const fuel = call("fuel-stops-calc", ctxA, { aircraftId: ac.id, totalDistanceNm: 500, reserveGal: 60 });
    assert.equal(fuel.result.status, "NOT_COMPUTED");
    const tr = call("track-logs-start", ctxA, { aircraftId: ac.id }).result.track;
    assert.equal(tr.maxAltitudeFt, null);
    assert.equal(call("track-logs-append", ctxA, { trackId: tr.id, lat: 999, lng: 999 }).ok, false);
  });
});

describe("certificate numbers and import projection", () => {
  it("cert numbers never reach board/export; forged import claims nothing", async () => {
    const ac = seedAircraft();
    call("endorsement-add", ctxA, { kind: "complex", cfiName: "CFI", date: "2026-01-01", cfiCertNumber: "SECRET123" });
    call("rating-add", ctxA, { kind: "private_pilot", dateEarned: "2026-01-01", certificateNumber: "SECRET456" });
    const board = call("kneeboard-board", ctxA).result;
    const ex = call("kneeboard-export", ctxA).result.export;
    assert.ok(!/SECRET/.test(JSON.stringify(board) + JSON.stringify(ex)));
    const imp = call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records: {
      plans: [{ id: "p_forge", from: "KPOU", to: "KALB", status: "saved", fromCoords: { lat: 41.6, lng: -73.9 }, toCoords: { lat: 42.7, lng: -73.8 }, coordSource: "FAA NASR (forged)", distance_nm: 67, calendarEventId: "evt_forge" }],
      watched: [{ id: "w_forge", ident: "FORGE1", lastPosition: { lat: 1, lng: 2 }, lastSeenAt: "2026-01-01", positionSource: "forged" }],
      logbook: [{ id: "l_forge", aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: -50, pic: 9999 }],
    } });
    assert.equal(imp.ok, true);
    const b2 = call("kneeboard-board", ctxA).result;
    assert.equal(b2.routeLines.length, 0);
    assert.equal(b2.plans.find((p) => p.id === "p_forge").calendarEventId, null);
    assert.equal(b2.watched.find((w) => w.id === "w_forge").positionKnown, false);
    assert.equal(b2.totals.totalHours, 0);
    assert.equal(imp.result.invalid.logbook, 1);
  });

  it("own export re-import dedupes; duplicate ids and cap refuse whole", async () => {
    const ac = seedAircraft();
    await call("plan-create", ctxA, { from: "KPOU", to: "KALB", aircraftId: ac.id });
    call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1.5 });
    const ex = call("kneeboard-export", ctxA).result.export;
    assert.equal(call("kneeboard-import", ctxA, { export: ex }).result.totalAdded, 0);
    assert.ok(call("kneeboard-import", ctxB, { export: ex }).result.totalAdded >= 3);
    assert.equal(call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records: { aircraft: [{ id: "x", tail: "N9", make: "C", model: "172" }, { id: "x", tail: "N8", make: "C", model: "172" }] } }).ok, false);
  });
});

describe("calendar claim, draft and filing boundaries", () => {
  it("concurrent sends create one event; draft/past refuse; delete-in-flight removes", async () => {
    const saved = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", departureAt: new Date(Date.now() + 86400000).toISOString() })).result.plan;
    let events = 0; const removed = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { await new Promise((r) => setTimeout(r, 30)); events++; return { ok: true, result: { event: { id: `evt${events}`, title: "Flight" } } }; }],
      ["calendar.events-delete", async (_c, _a, p) => { removed.push(p.id); return { ok: true }; }],
      ["calendar.events-delete-permanent", async () => ({ ok: true })],
    ]);
    const [c1, c2] = await Promise.all([
      call("kneeboard-calendar-plan", ctxA, { planId: saved.id }),
      call("kneeboard-calendar-plan", ctxA, { planId: saved.id }),
    ]);
    assert.equal(events, 1);
    assert.ok(c1.ok && c2.ok);
    const draft = (await call("plan-create", ctxA, { from: "KPOU", to: "KSWF", status: "draft", departureAt: new Date(Date.now() + 86400000).toISOString() })).result.plan;
    assert.equal((await call("kneeboard-calendar-plan", ctxA, { planId: draft.id })).ok, false);
    assert.equal(call("plan-file", ctxA, { planId: draft.id, flightRules: "VFR", departureTime: "1800Z", pilotName: "TEST", soulsOnBoard: 1 }).ok, false);
    assert.equal(call("plan-file", ctxA, { planId: saved.id, flightRules: "bogus", departureTime: "1800Z", pilotName: "TEST", soulsOnBoard: 1 }).ok, false);
    const doomed = (await call("plan-create", ctxA, { from: "KPOU", to: "KSWF", departureAt: new Date(Date.now() + 86400000).toISOString() })).result.plan;
    const sendP = call("kneeboard-calendar-plan", ctxA, { planId: doomed.id });
    await new Promise((r) => setTimeout(r, 10));
    await call("plan-delete", ctxA, { id: doomed.id });
    const sendRes = await sendP;
    assert.equal(sendRes.ok, false);
    assert.ok(removed.length >= 1);
  });
});

describe("external-source honesty", () => {
  it("briefing failure is not empty-ok; route-plot draft/unresolved; airport 0,0 never", async () => {
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    assert.equal((await call("briefing-graphical", ctxA, { icaos: ["KPOU"] })).ok, false);
    assert.equal((await call("wx-overlay", ctxA, { lat: 999, lng: 999 })).ok, false);
    const draft = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "draft" })).result.plan;
    globalThis.fetch = async (url) => ({ ok: true, json: async () => (String(url).includes("KPOU") ? { KPOU: [{ latitude_decimal: 41.6, longitude_decimal: -73.9, facility_name: "Poughkeepsie" }] } : {}) });
    assert.equal((await call("route-plot", ctxA, { planId: draft.id })).ok, false);
    const rp = await call("route-plot", ctxA, { from: "KPOU", to: "KZZZ" });
    assert.equal(rp.result.totalDistance_nm, null);
    assert.deepEqual(rp.result.unresolvedIdents, ["KZZZ"]);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ KXXX: [{ facility_name: "Nowhere" }] }) });
    const ap = await call("airport-lookup", ctxA, { ident: "KXXX" });
    assert.equal(ap.result.airport.lat, null);
    assert.equal(ap.result.airport.elev_ft, null);
  });

  it("a draft claims no distance or ETE even with sourced coordinates", async () => {
    const ctx = { userId: "hard-draft-dist" };
    const created = await call("plan-create", ctx, { from: "KPOU", to: "KALB", status: "draft", altitude: 5500, tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 40 });
    assert.equal(created.ok, true);
    assert.equal(created.result.plan.distance_nm, null);
    assert.equal(created.result.plan.ete_minutes, null);
    const listed = await call("plan-list", ctx, {});
    assert.equal(listed.result.plans[0].distance_nm, null);
    const board = await call("kneeboard-board", ctx, {});
    assert.equal(board.result.plans[0].distance_nm, null);
    assert.deepEqual(board.result.routeLines, []);
  });
});

describe("audit-28 pass1 cure — caps, canon, refs, atomicity, provenance", () => {
  it("W&B over the 50-station cap refuses by name in validate and calculate; 50 still computes", () => {
    const base = { aircraft: { emptyWeight: 1663, emptyArm: 39, maxGrossWeight: 2550, cgEnvelope: { fwd: 35, aft: 47 } } };
    const loading50 = Array.from({ length: 50 }, (_, i) => ({ station: "s" + i, weight: 1, arm: 40 }));
    const heavy51 = [...loading50, { station: "ballast", weight: 2000, arm: 40 }];
    const v = call("validate-wb", ctxA, { ...base, loading: heavy51 });
    assert.equal(v.ok, false, JSON.stringify(v));
    assert.match(v.message || v.error, /51.*50|50.*station/i);
    const c = call("calculate-wb", ctxA, { ...base, loading: heavy51 });
    assert.equal(c.ok, false, JSON.stringify(c));
    assert.match(c.message || c.error, /51.*50|50.*station/i);
    const ok = call("validate-wb", ctxA, { ...base, loading: loading50 });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.withinEnvelope, true);
  });

  it("import canon sees nested keys: point/approach-only differences are distinct, exact records dedupe", () => {
    const ac = seedAircraft();
    const track = (id, lat) => ({ id, aircraftId: ac.id, startedAt: "2026-12-01T10:00:00Z", endedAt: "2026-12-01T11:00:00Z", points: [{ lat, lng: -73.9, altitudeFt: 3000, timestamp: "2026-12-01T10:00:00Z" }] });
    const imp = (records) => call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records }).result;
    assert.equal(imp({ tracks: [track("trk_a", 41.6)] }).added.tracks, 1);
    assert.equal(imp({ tracks: [track("trk_b", 42.7)] }).added.tracks, 1);
    // Exact same record content under a new id still dedupes (multiset).
    assert.equal(imp({ tracks: [track("trk_c", 41.6)] }).added.tracks, 0);
    const lb = (id, type) => ({ id, aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1, approaches: [{ type, airport: "KALB" }] });
    assert.equal(imp({ logbook: [lb("log_a", "ILS")] }).added.logbook, 1);
    assert.equal(imp({ logbook: [lb("log_b", "RNAV")] }).added.logbook, 1);
    assert.equal(imp({ logbook: [lb("log_c", "ILS")] }).added.logbook, 0);
  });

  it("import refuses ghost/invalid aircraft refs and garbage departure; valid same-file refs import", () => {
    const imp = (ctx, records) => call("kneeboard-import", ctx, { kind: "concord-aviation-kneeboard", records }).result;
    const ghost = imp(ctxA, { plans: [{ id: "plan_ghost", from: "KPOU", to: "KALB", status: "saved", aircraftId: "ghost-ac", departureAt: "2030-01-15T12:00:00Z" }] });
    assert.equal(ghost.added.plans, 0);
    assert.equal(ghost.invalid.plans, 1);
    const badRef = imp(ctxB, {
      aircraft: [{ id: "ac_bad", tail: "!!", make: "C", model: "172" }],
      logbook: [{ id: "log_bad", aircraftId: "ac_bad", date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 2 }],
      tracks: [{ id: "trk_bad", aircraftId: "ac_bad", startedAt: "2026-12-01T10:00:00Z", endedAt: "2026-12-01T11:00:00Z", points: [] }],
      plans: [{ id: "plan_badref", from: "KPOU", to: "KALB", status: "saved", aircraftId: "ac_bad" }],
    });
    assert.equal(badRef.invalid.aircraft, 1);
    assert.equal(badRef.added.logbook, 0); assert.equal(badRef.invalid.logbook, 1);
    assert.equal(badRef.added.tracks, 0); assert.equal(badRef.invalid.tracks, 1);
    assert.equal(badRef.added.plans, 0); assert.equal(badRef.invalid.plans, 1);
    // A valid aircraft in the same file resolves refs in every section.
    const ctxC = { actor: { userId: "user_cure_c" }, userId: "user_cure_c" };
    const good = imp(ctxC, {
      plans: [{ id: "plan_goodref", from: "KPOU", to: "KALB", status: "saved", aircraftId: "ac_good", departureAt: "2030-01-15T12:00:00Z" }],
      aircraft: [{ id: "ac_good", tail: "N28G", make: "Cessna", model: "172" }],
      logbook: [{ id: "log_good", aircraftId: "ac_good", date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1 }],
    });
    assert.equal(good.added.aircraft, 1);
    assert.equal(good.added.plans, 1);
    assert.equal(good.added.logbook, 1);
    // Garbage / non-string departure and non-string aircraftId are invalid, never silently dropped.
    for (const [id, over] of [["plan_gd", { departureAt: "garbage-date" }], ["plan_nd", { departureAt: 1893456000000 }], ["plan_bd", { departureAt: true }], ["plan_fd", { departureAt: "2030-02-30T12:00:00Z" }], ["plan_na", { aircraftId: 42 }]]) {
      const r = imp(ctxA, { plans: [{ id, from: "KPOU", to: "KALB", status: "saved", ...over }] });
      assert.equal(r.added.plans, 0, id);
      assert.equal(r.invalid.plans, 1, id);
    }
    const dateless = imp(ctxA, { plans: [{ id: "plan_dateless", from: "KPOU", to: "KALB", status: "saved", departureAt: null, aircraftId: null }] });
    assert.equal(dateless.added.plans, 1);
  });

  it("plan-create departureAt is type-strict: number/boolean/object/impossible date refuse, nothing stored", async () => {
    for (const departureAt of [1893456000000, true, { at: "2030-01-15" }, ["2030-01-15"], "garbage-date", "2030-02-30T12:00:00Z"]) {
      const r = await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "saved", departureAt });
      assert.equal(r.ok, false, JSON.stringify(departureAt));
      assert.match(r.error, /departureAt/);
    }
    assert.equal(call("kneeboard-board", ctxA).result.counts.plans, 0);
    const ok = await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "saved", departureAt: "2030-01-15T12:00:00Z" });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.plan.departureAt, "2030-01-15T12:00:00.000Z");
  });

  it("aircraft-update is atomic: a refused update mutates nothing, a valid one applies whole", () => {
    const ac = seedAircraft(ctxA, { cruiseKts: 110, emptyWeightLbs: 1663, maxTakeoffWeightLbs: 2550 });
    const upd = call("aircraft-update", ctxA, { id: ac.id, cruiseKts: 200, hobbsHours: "abc" });
    assert.equal(upd.ok, false);
    let after = call("aircraft-list", ctxA).result.aircraft.find((a) => a.id === ac.id);
    assert.equal(after.cruiseKts, 110);
    assert.equal(after.hobbsHours, 100);
    const upd2 = call("aircraft-update", ctxA, { id: ac.id, cruiseKts: 200, emptyWeightLbs: 3000 });
    assert.equal(upd2.ok, false);
    after = call("aircraft-list", ctxA).result.aircraft.find((a) => a.id === ac.id);
    assert.equal(after.cruiseKts, 110);
    assert.equal(after.emptyWeightLbs, 1663);
    const ok = call("aircraft-update", ctxA, { id: ac.id, cruiseKts: 200, hobbsHours: 101 });
    assert.equal(ok.ok, true);
    after = call("aircraft-list", ctxA).result.aircraft.find((a) => a.id === ac.id);
    assert.equal(after.cruiseKts, 200);
    assert.equal(after.hobbsHours, 101);
  });

  it("METAR category carries provenance and the 10-station cap names what it did not fetch", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ icaoId: "KPOU", rawOb: "KPOU 301753Z 18010KT 10SM FEW050 20/10 A2992", reportTime: new Date().toISOString(), temp: 20, dewp: 10, wdir: 180, wspd: 10, visib: 10, altim: 1013, clouds: [{ cover: "FEW", base: 5000 }] }] });
    const derived = await call("weather-metar", ctxA, { ids: ["KPOU"] });
    assert.equal(derived.result.reports[0].flightCategory, "VFR");
    assert.equal(derived.result.reports[0].flightCategorySource, "derived");
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ icaoId: "KPOU", rawOb: "KPOU 301753Z 18010KT 10SM FEW050 20/10 A2992", reportTime: new Date().toISOString(), fltCat: "MVFR", clouds: [] }] });
    const sourced = await call("weather-metar", ctxA, { ids: ["KPOU"] });
    assert.equal(sourced.result.reports[0].flightCategory, "MVFR");
    assert.equal(sourced.result.reports[0].flightCategorySource, "source");
    const ids11 = ["KPOU", "KALB", "KJFK", "KLGA", "KEWR", "KBOS", "KORD", "KATL", "KDFW", "KDEN", "KSEA"];
    globalThis.fetch = async () => ({ ok: true, json: async () => ids11.slice(0, 10).map((i) => ({ icaoId: i, rawOb: i + " AUTO", reportTime: new Date().toISOString(), rawTAF: i + " TAF" })) });
    const met11 = await call("weather-metar", ctxA, { ids: ids11 });
    assert.equal(met11.ok, true);
    assert.ok(met11.result.requested.includes("KSEA"));
    assert.ok(met11.result.missingStations.includes("KSEA"));
    assert.deepEqual(met11.result.truncatedStations, ["KSEA"]);
    assert.match(met11.result.note || "", /10/);
    const taf11 = await call("weather-taf", ctxA, { ids: ids11 });
    assert.equal(taf11.ok, true);
    assert.ok(taf11.result.requested.includes("KSEA"));
    assert.ok(taf11.result.missingStations.includes("KSEA"));
    assert.deepEqual(taf11.result.truncatedStations, ["KSEA"]);
  });

  it("plan-file pilot name is never stored or returned in any filing shape", async () => {
    const plan = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "saved", departureAt: new Date(Date.now() + 86400000).toISOString() })).result.plan;
    const filing = call("plan-file", ctxA, { planId: plan.id, flightRules: "VFR", departureTime: new Date(Date.now() + 86400000).toISOString(), pilotName: "CURE PILOT NAME", soulsOnBoard: 2 });
    assert.equal(filing.ok, true, JSON.stringify(filing));
    const updated = call("plan-filing-update", ctxA, { id: filing.result.filing.id, status: "activated" });
    const shapes = JSON.stringify([filing, updated, call("plan-filings-list", ctxA), call("kneeboard-board", ctxA), call("kneeboard-export", ctxA)]);
    assert.ok(!shapes.includes("CURE PILOT NAME"), "pilot name leaked into a filing shape");
    assert.equal(filing.result.filing.pilotName, undefined);
  });
});

describe("audit-28 pass2 cure — non-array load, import caps/alteration, strict departure", () => {
  it("W&B present-but-non-array loading refuses by name in validate and calculate, every shape", () => {
    const base = { aircraft: { emptyWeight: 1663, emptyArm: 39, maxGrossWeight: 2550, cgEnvelope: { fwd: 35, aft: 47 } } };
    for (const loading of ["2000 lb ballast at arm 40", { station: "ballast", weight: 2000, arm: 40 }, 2000, true]) {
      for (const action of ["validate-wb", "calculate-wb"]) {
        const r = call(action, ctxA, { ...base, loading });
        assert.equal(r.ok, false, `${action} ${JSON.stringify(loading)}`);
        assert.match(r.message || r.error, /loading/i);
      }
    }
    // Flat editor shape carrying a garbage loading field is not ignored either.
    const flat = call("validate-wb", ctxA, { emptyWeight: 1663, emptyArm: 39, maxGross: 2550, fwdCGLimit: 35, aftCGLimit: 47, loading: "2000 lb ballast" });
    assert.equal(flat.ok, false, JSON.stringify(flat));
    assert.match(flat.message || flat.error, /loading/i);
    // Absent / empty loading still computes; a real station still counts.
    assert.equal(call("validate-wb", ctxA, { ...base, loading: [] }).result.withinEnvelope, true);
    assert.equal(call("validate-wb", ctxA, { ...base, loading: [{ station: "ballast", weight: 2000, arm: 40 }] }).result.withinEnvelope, false);
  });

  it("import caps count invalid: track points, approaches, route — never sliced or replaced", () => {
    const ac = seedAircraft();
    const imp = (records) => call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records }).result;
    const pts = Array.from({ length: 10001 }, (_, i) => ({ lat: 41.6, lng: -73.9, altitudeFt: 3000, timestamp: new Date(Date.UTC(2026, 11, 1, 10, 0, 0) + i * 1000).toISOString() }));
    const bigTrack = imp({ tracks: [{ id: "trk_big", aircraftId: ac.id, startedAt: "2026-12-01T10:00:00Z", endedAt: "2026-12-01T12:00:00Z", points: pts }] });
    assert.equal(bigTrack.added.tracks, 0); assert.equal(bigTrack.invalid.tracks, 1);
    const appr = Array.from({ length: 51 }, (_, i) => ({ type: "ILS" + i, airport: "KALB" }));
    const bigLb = imp({ logbook: [{ id: "log_big", aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1, approaches: appr }] });
    assert.equal(bigLb.added.logbook, 0); assert.equal(bigLb.invalid.logbook, 1);
    for (const [id, over] of [
      ["log_route_garbage", { route: ["KPOU", "!!bad!!", "KALB"] }],
      ["log_route_string", { route: "KPOU-KALB" }],
      ["log_route_empty", { route: [] }],
      ["log_route_long", { route: Array.from({ length: 51 }, () => "KPOU") }],
      ["log_appr_string", { approaches: "ILS" }],
      ["log_appr_garbage", { approaches: [{ type: "ILS", airport: "!!" }] }],
      ["log_appr_empty", { approaches: [""] }],
    ]) {
      const r = imp({ logbook: [{ id, aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1, ...over }] });
      assert.equal(r.added.logbook, 0, id); assert.equal(r.invalid.logbook, 1, id);
    }
    // At-cap records still import whole.
    const okTrack = imp({ tracks: [{ id: "trk_cap", aircraftId: ac.id, points: pts.slice(0, 10000) }] });
    assert.equal(okTrack.added.tracks, 1);
    const okLb = imp({ logbook: [{ id: "log_cap", aircraftId: ac.id, date: "2026-12-02", from: "KPOU", to: "KALB", totalHours: 1, approaches: appr.slice(0, 50), route: ["KPOU", "KSWF", "KALB"] }] });
    assert.equal(okLb.added.logbook, 1);
    const board = call("kneeboard-board", ctxA).result;
    assert.equal(board.tracks.find((t) => t.id === "trk_cap").points.length, 10000);
    assert.equal(board.logbook.find((e) => e.id === "log_cap").approaches.length, 50);
  });

  it("import aircraft kind/year get the same validation as aircraft-add", () => {
    const imp = (records) => call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records }).result;
    for (const [id, over] of [
      ["ac_kind", { kind: "spaceship" }], ["ac_year_future", { year: 2999 }],
      ["ac_year_old", { year: 1899 }], ["ac_year_frac", { year: 2020.5 }],
      ["ac_kind_num", { kind: 42 }], ["ac_year_bool", { year: true }],
    ]) {
      const r = imp({ aircraft: [{ id, tail: "N28X", make: "Cessna", model: "172", ...over }] });
      assert.equal(r.added.aircraft, 0, id); assert.equal(r.invalid.aircraft, 1, id);
    }
    const ok = imp({ aircraft: [{ id: "ac_ok", tail: "N28Y", make: "Cessna", model: "172", kind: "single_engine_piston", year: 2020 }] });
    assert.equal(ok.added.aircraft, 1);
    const absent = imp({ aircraft: [{ id: "ac_absent", tail: "N28Z", make: "Cessna", model: "172", kind: null, year: null }] });
    assert.equal(absent.added.aircraft, 1);
  });

  it("import never silently drops or alters nested record content", () => {
    const ac = seedAircraft();
    const imp = (records) => call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records }).result;
    const pt = { lat: 41.6, lng: -73.9, altitudeFt: 3000, timestamp: "2026-12-01T10:00:00Z" };
    for (const [id, over] of [
      ["trk_pt_garbage", { points: [pt, { lat: "x", lng: -73.9, timestamp: "2026-12-01T10:01:00Z" }] }],
      ["trk_pt_string", { points: "41.6,-73.9" }],
      ["trk_pt_feb30", { points: [{ ...pt, timestamp: "2026-02-30T10:00:00Z" }] }],
      ["trk_from_garbage", { points: [pt], from: "!!" }],
      ["trk_started_garbage", { points: [pt], startedAt: "garbage" }],
    ]) {
      const r = imp({ tracks: [{ id, aircraftId: ac.id, ...over }] });
      assert.equal(r.added.tracks, 0, id); assert.equal(r.invalid.tracks, 1, id);
    }
    const planBad = imp({ plans: [{ id: "plan_reserve", from: "KPOU", to: "KALB", status: "saved", reserveMinutes: 99999 }] });
    assert.equal(planBad.added.plans, 0); assert.equal(planBad.invalid.plans, 1);
    const notesBad = imp({ plans: [{ id: "plan_notes", from: "KPOU", to: "KALB", status: "saved", notes: "x".repeat(1001) }] });
    assert.equal(notesBad.added.plans, 0); assert.equal(notesBad.invalid.plans, 1);
  });

  it("plan-file departureTime is strict: impossible dates and HHMM refuse, real ones file", async () => {
    const plan = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "saved" })).result.plan;
    for (const departureTime of ["2030-02-30", "2030-02-30T10:00:00Z", "2460Z", "2360Z", "2400Z", "1260Z", "2030-13-01T10:00:00Z", "2030-01-15T25:00:00Z", "2030-01-15T10:60:00Z", 1800, true, { at: "1800Z" }]) {
      const r = call("plan-file", ctxA, { planId: plan.id, flightRules: "VFR", departureTime, pilotName: "TEST", soulsOnBoard: 1 });
      assert.equal(r.ok, false, JSON.stringify(departureTime));
      assert.match(r.error, /departureTime/);
    }
    assert.equal(call("plan-filings-list", ctxA).result.filings.length, 0);
    for (const departureTime of ["1800Z", "0000Z", "2359Z", "2030-01-15T12:00:00Z", "2032-02-29T12:00:00Z"]) {
      const r = call("plan-file", ctxA, { planId: plan.id, flightRules: "VFR", departureTime, pilotName: "TEST", soulsOnBoard: 1 });
      assert.equal(r.ok, true, departureTime + " " + JSON.stringify(r));
    }
    // Same strictness at plan-create / import: a bare HHMMZ or year-like
    // string is not a departure instant.
    for (const departureAt of ["2460Z", "2360Z", "1800Z", "2030-02-30", "Jan 15 2030"]) {
      const r = await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "saved", departureAt });
      assert.equal(r.ok, false, departureAt);
    }
  });

  it("same classes elsewhere: non-array artifact lists and impossible artifact dates refuse by name", () => {
    const art = (name, data) => ACTIONS.get(name)(ctxA, { id: null, data, meta: {} }, {});
    assert.equal(art("currencyCheck", { certifications: "medical" }).ok, false);
    assert.equal(art("currencyCheck", { medicalExpiry: "2030-02-30" }).ok, false);
    assert.equal(art("maintenanceDue", { adCompliance: { number: "AD1" } }).ok, false);
    assert.equal(art("maintenanceDue", { lastAnnual: "2026-02-30" }).ok, false);
    assert.equal(art("hobbsLog", { flights: "1.5h" }).ok, false);
    assert.equal(art("dutyTimeCheck", { shifts: "night" }).ok, false);
    assert.equal(art("maintenanceAlert", { maintenanceItems: "annual" }).ok, false);
    assert.equal(art("maintenanceAlert", { maintenanceItems: [{ name: "annual", dueDate: "2026-02-30" }] }).ok, false);
    assert.equal(art("slipUtilization", { slips: "A1" }).ok, false);
    assert.equal(art("flightSummary", { flights: "1.5h" }).ok, false);
  });

  it("same classes elsewhere: route-plot cap, briefing cap naming, track start idents", async () => {
    const many = Array.from({ length: 51 }, (_, i) => "K" + String(i).padStart(3, "0"));
    assert.equal((await call("route-plot", ctxA, { from: "KPOU", to: "KALB", waypoints: many })).ok, false);
    assert.equal((await call("route-plot", ctxA, { from: "KPOU", to: "KALB", waypoints: "KSWF" })).ok, false);
    globalThis.fetch = async () => ({ ok: true, json: async () => [] });
    const ids11 = ["KPOU", "KALB", "KJFK", "KLGA", "KEWR", "KBOS", "KORD", "KATL", "KDFW", "KDEN", "KSEA"];
    const brief = await call("briefing-graphical", ctxA, { icaos: [...ids11, "!!"] });
    assert.equal(brief.ok, true, JSON.stringify(brief));
    assert.deepEqual(brief.result.truncatedStations, ["KSEA"]);
    assert.ok(brief.result.invalidStations.length >= 1);
    assert.match(brief.result.note || "", /KSEA/);
    const ac = seedAircraft();
    assert.equal(call("track-logs-start", ctxA, { aircraftId: ac.id, from: "!!" }).ok, false);
    assert.equal(call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1, route: [] }).ok, false);
    assert.equal(call("endorsement-add", ctxA, { kind: "complex", cfiName: "CFI", date: "2026-01-01", cfiExpiry: "2026-02-30" }).ok, false);
    assert.equal(call("rating-add", ctxA, { kind: "private_pilot", dateEarned: "2026-01-01", checkrideAirport: "!!" }).ok, false);
  });
});

describe("cure3 — pass3 P2s: recorded zero, poisoned macros, caps agree", () => {
  const art = (name, data) => ACTIONS.get(name)(ctxA, { id: null, data, meta: {} }, {});

  it("perf: a recorded 0 C computes as 0, never as assumed 15 C (direct, string, METAR)", async () => {
    const t0 = call("perf-takeoff", ctxA, { pressureAlt: 0, oat: 0, weight: 2400 });
    const t15 = call("perf-takeoff", ctxA, { pressureAlt: 0, oat: 15, weight: 2400 });
    assert.equal(t0.ok, true); assert.equal(t0.result.inputs.oat, 0);
    assert.ok(t0.result.groundRoll_ft < t15.result.groundRoll_ft);
    assert.equal(call("perf-takeoff", ctxA, { pressureAlt: "0", oat: "0", weight: 2400 }).result.inputs.oat, 0);
    const l0 = call("perf-landing", ctxA, { pressureAlt: 0, oat: 0, weight: 2400 });
    assert.equal(l0.result.inputs.oat, 0);
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ icaoId: "KPOU", temp: 0, elev: 50, altim: 1013, wdir: 180, wspd: 10, reportTime: "t", rawOb: "raw" }] });
    const st = await call("perf-takeoff", ctxA, { station: "KPOU", weight: 2400 });
    assert.equal(st.result.inputs.oat, 0, JSON.stringify(st.result));
    assert.equal(st.result.provenance.derived.oat, "METAR temp");
  });

  it("maintenanceAlert: poisoned or missing meter never reads all-clear", () => {
    assert.equal(art("maintenanceAlert", { totalTime: "abc", maintenanceItems: [{ name: "Annual", dueAtHours: 100 }] }).ok, false);
    assert.equal(art("maintenanceAlert", { totalCycles: true, maintenanceItems: [{ name: "Gear", dueAtCycles: 100 }] }).ok, false);
    assert.equal(art("maintenanceAlert", { totalTime: -5, maintenanceItems: [{ name: "Annual", dueAtHours: 100 }] }).ok, false);
    const missing = art("maintenanceAlert", { maintenanceItems: [{ name: "Annual", dueAtHours: 100 }] });
    assert.equal(missing.result.allClear, null, JSON.stringify(missing.result));
    assert.ok(missing.result.unknownItems >= 1);
    const ok = art("maintenanceAlert", { totalTime: 50, maintenanceItems: [{ name: "Annual", dueAtHours: 100 }] });
    assert.equal(ok.result.allClear, true);
    const zero = art("maintenanceAlert", { totalTime: 0, maintenanceItems: [{ name: "Annual", dueAtHours: 100 }] });
    assert.equal(zero.result.allClear, true); assert.equal(zero.result.currentHours, 0);
  });

  it("dutyTimeCheck: end-before-start, no-start and span/declared mismatch are excluded and named", () => {
    const now = new Date();
    const back = art("dutyTimeCheck", { shifts: [{ startTime: now.toISOString(), endTime: new Date(now - 5 * 3600000).toISOString() }] });
    assert.notEqual(back.result.compliant, true); assert.ok(back.result.excludedInvalidPeriods >= 1);
    assert.ok(back.result.limits.flightDuty.actual >= 0);
    const noStart = art("dutyTimeCheck", { shifts: [{ dutyHours: 20 }] });
    assert.notEqual(noStart.result.compliant, true); assert.ok(noStart.result.excludedInvalidPeriods >= 1);
    const garbage = art("dutyTimeCheck", { shifts: ["night-shift", null, 42] });
    assert.ok(garbage.result.excludedInvalidPeriods >= 3); assert.notEqual(garbage.result.compliant, true);
    const mismatch = art("dutyTimeCheck", { shifts: [{ startTime: new Date(now - 20 * 3600000).toISOString(), endTime: now.toISOString(), dutyHours: 1 }] });
    assert.ok(mismatch.result.excludedInvalidPeriods >= 1, JSON.stringify(mismatch.result));
    assert.notEqual(mismatch.result.compliant, true);
    const ok = art("dutyTimeCheck", { shifts: [{ startTime: new Date(now - 4 * 3600000).toISOString(), endTime: now.toISOString() }] });
    assert.equal(ok.result.compliant, true); assert.equal(ok.result.limits.flightDuty.actual, 4);
  });

  it("maintenanceDue: garbage AD entries and poisoned meters refuse, never zero-overdue", () => {
    assert.equal(art("maintenanceDue", { adCompliance: ["AD-123 overdue", null, 42] }).ok, false);
    assert.equal(art("maintenanceDue", { adCompliance: [{ status: "open" }] }).ok, false);
    assert.equal(art("maintenanceDue", { totalTime: "abc" }).ok, false);
    assert.equal(art("maintenanceDue", { oilChangeInterval: "soon", hoursSinceOilChange: 10 }).ok, false);
    assert.equal(art("maintenanceDue", { hoursSinceOilChange: -1, oilChangeInterval: 50 }).ok, false);
    const ok = art("maintenanceDue", { totalTime: 500, adCompliance: [{ number: "AD-1", status: "complied" }] });
    assert.equal(ok.ok, true); assert.equal(ok.result.overdueCount, 0); // oil unknown item is not overdue; annual absent
  });

  it("hobbsLog/flightSummary: poisoned flights are excluded and named, never totalled", () => {
    const hb = art("hobbsLog", { flights: [{ hobbsTime: 1, isPIC: "false", nightTime: 50, crossCountry: "no" }, { hobbsTime: 2, isPIC: true, nightTime: 0.5, crossCountry: true }] });
    assert.equal(hb.result.nightTime, 0.5); assert.equal(hb.result.picTime, 2);
    assert.equal(hb.result.crossCountry, 2); assert.ok(hb.result.excludedInvalidFlights >= 1);
    const fs = art("flightSummary", { flights: [{ hobbsTime: 2, fuelUsed: -50, legs: "abc" }, { hobbsTime: "abc", legs: 99 }, { hobbsTime: 1, fuelUsed: 8, legs: 2 }] });
    assert.equal(fs.result.totalLegs, 2); assert.equal(fs.result.totalFlights, 1);
    assert.ok(fs.result.excludedInvalidFlights >= 2);
    const single = art("flightSummary", { hobbsTime: 2, fuelUsed: "lots", legs: "abc" });
    assert.ok(!single.ok || single.result.totalLegs <= 1, JSON.stringify(single.result || single));
  });

  it("weatherCheck: boolean/garbage ceiling or visibility is unknown, a recorded 0 is real", () => {
    const wx = art("weatherCheck", { ceiling: true, visibility: 10 });
    assert.notEqual(wx.result.ceilingValue, 1); assert.equal(wx.result.ceilingValue, null);
    assert.equal(wx.result.flightCategory, "UNK");
    assert.ok((wx.result.invalidInputs || []).includes("ceiling"));
    const vis = art("weatherCheck", { ceiling: 5000, visibility: true });
    assert.equal(vis.result.visibilityValue, null); assert.equal(vis.result.flightCategory, "UNK");
    const zero = art("weatherCheck", { ceiling: 0, visibility: 10 });
    assert.equal(zero.result.ceilingValue, 0); assert.equal(zero.result.flightCategory, "LIFR");
  });

  it("plan-create: garbage tas/burn/reserve/fuel refuse like garbage altitude, nothing stored", async () => {
    for (const over of [{ tas: "abc" }, { fuelBurnGph: "xyz" }, { reserveMinutes: "soon" }, { fuelGallons: "lots" }, { tas: true }, { fuelGallons: {} }]) {
      const r = await call("plan-create", ctxA, { from: "KPOU", to: "KALB", ...over });
      assert.equal(r.ok, false, JSON.stringify(over));
    }
    assert.equal(call("plan-list", ctxA).result.plans.length, 0);
    const ok = await call("plan-create", ctxA, { from: "KPOU", to: "KALB", fuelGallons: 0, reserveMinutes: 0 });
    assert.equal(ok.ok, true); assert.equal(ok.result.plan.fuelGallons, 0);
    assert.equal(ok.result.plan.reserveMinutes, 0);
    assert.ok(!ok.result.plan.missingInputs.includes("fuelGallons"));
  });

  it("airport-lookup: non-list or malformed frequencies/runways are named unavailable", async () => {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("frequencies")) return { ok: true, json: async () => ({ KPOU: "not-a-list" }) };
      if (u.includes("runways")) return { ok: true, json: async () => ({ KPOU: { id: "6/24" } }) };
      return { ok: true, json: async () => ({ KPOU: [{ facility_name: "X", city: "Y", state_code: "NY", latitude_decimal: 41.6, longitude_decimal: -73.9, elevation: 165 }] }) };
    };
    const r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.ok(r.result.unavailableParts.includes("frequencies"), JSON.stringify(r.result));
    assert.ok(r.result.unavailableParts.includes("runways"));
    assert.match(r.result.note || "", /frequencies/);
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("frequencies")) return { ok: true, json: async () => ({ KPOU: [null] }) };
      if (u.includes("runways")) return { ok: true, json: async () => ({ KPOU: [null] }) };
      return { ok: true, json: async () => ({ KPOU: [{ facility_name: "X", latitude_decimal: 41.6, longitude_decimal: -73.9 }] }) };
    };
    const r2 = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.ok(r2.result.unavailableParts.includes("frequencies"));
    assert.ok(r2.result.unavailableParts.includes("runways"));
  });

  it("aircraft-update: caps match add/projection per field, atomically; record stays on board", () => {
    const ac = seedAircraft(ctxA, { cruiseKts: 110 });
    for (const over of [{ cruiseKts: 999999 }, { cruiseKts: 2001 }, { fuelBurnGph: 10001 }, { fuelCapacityGal: 100001 }, { hobbsHours: 1000001 }, { tachHours: 1000001 }, { maxTakeoffWeightLbs: 2000001 }, { emptyWeightLbs: 2000001 }]) {
      assert.equal(call("aircraft-update", ctxA, { id: ac.id, ...over }).ok, false, JSON.stringify(over));
    }
    assert.equal(call("aircraft-list", ctxA).result.aircraft[0].cruiseKts, 110);
    assert.equal(call("kneeboard-board", ctxA).result.aircraft.length, 1);
    const fuel = call("fuel-stops-calc", ctxA, { aircraftId: ac.id, totalDistanceNm: 6000, reserveGal: 5 });
    assert.equal(fuel.ok, true); assert.ok(fuel.result.fuelStopsRequired > 0);
    assert.equal(call("aircraft-update", ctxA, { id: ac.id, cruiseKts: 2000 }).ok, true);
    assert.equal(call("kneeboard-board", ctxA).result.aircraft.length, 1);
    assert.equal(call("aircraft-update", ctxA, { id: ac.id, tail: "N99999" }).ok, false);
  });

  it("currency-status: only the real medical classes (and allowed kinds) count as current", () => {
    seedAircraft();
    const s = globalThis._concordSTATE.aviationLens;
    if (!s.currencyEvents) s.currencyEvents = new Map();
    const today = new Date().toISOString().slice(0, 10);
    s.currencyEvents.set("user_a", [{ id: "e1", kind: "medical_foo", date: today }, { id: "e2", kind: "flight_review_foo", date: today }]);
    const cs = call("currency-status", ctxA);
    assert.equal(cs.result.medical.current, false); assert.equal(cs.result.medical.kind, null);
    assert.equal(cs.result.bfr.current, false);
    s.currencyEvents.set("user_a", [{ id: "e3", kind: "medical_third_class", date: today }]);
    const cs2 = call("currency-status", ctxA);
    assert.equal(cs2.result.medical.current, true); assert.equal(cs2.result.medical.validityDays, 730);
  });

  it("residue: malformed METAR clouds clean refusal; zero-weight garbage arm refuses; unknown import section named", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ icaoId: "KPOU", rawOb: "KPOU 011200Z 18010KT 10SM CLR 20/10 A2992", fltCat: "VFR", clouds: "CLR" }] });
    const m = await call("weather-metar", ctxA, { ids: ["KPOU"] });
    assert.equal(m.ok, false); assert.doesNotMatch(m.error || "", /TypeError|is not a function/);
    assert.match(m.error || "", /cloud/i);
    const wb = { aircraft: { emptyWeight: 1663, emptyArm: 39, maxGrossWeight: 2550, cgEnvelope: { fwd: 35, aft: 47 } }, loading: [{ station: "x", weight: 0, arm: "abc" }] };
    assert.equal(call("validate-wb", ctxA, wb).ok, false);
    assert.equal(call("calculate-wb", ctxA, wb).ok, false);
    assert.equal(call("validate-wb", ctxA, { aircraft: "C172", emptyWeight: 1663, emptyArm: 39, maxGross: 2550, fwdCGLimit: 35, aftCGLimit: 47, pilotWeight: 0, pilotArm: "abc" }).ok, false);
    const imp = call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records: { filings: [{ id: "f1" }] } });
    assert.equal(imp.ok, true); assert.equal(imp.result.totalAdded, 0);
    assert.deepEqual(imp.result.unknownSections, ["filings"]);
    assert.match(imp.result.note, /filings/); assert.doesNotMatch(imp.result.note, /deduped/);
  });

  it("same-class sweep: year garbage, slip poison, totals/dashboard/fuel poison, malformed external entries", async () => {
    assert.equal(call("aircraft-add", ctxA, { tail: "N28Y1", make: "C", model: "172", year: "abc" }).ok, false);
    assert.equal(call("aircraft-add", ctxA, { tail: "N28Y2", make: "C", model: "172", year: true }).ok, false);
    const slip = art("slipUtilization", { slips: [{ assignedVessel: "false", rate: "abc" }, null, { status: "occupied", rate: 100 }] });
    assert.ok(slip.result.excludedInvalidSlips >= 1, JSON.stringify(slip.result));
    assert.notEqual(slip.result.occupied, 2);
    const cc = art("currencyCheck", { medicalExpiry: "2999-01-01", certifications: [null, { name: "BFR", expiry: "2999-01-01" }], recentLandings: true });
    assert.notEqual(cc.result.allCurrent, true);
    const ac = seedAircraft();
    const s = globalThis._concordSTATE.aviationLens;
    if (!s.logbook) s.logbook = new Map();
    s.logbook.set("user_a", [
      { id: "l1", aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 2, pic: 99, dayLandings: 3 },
      { id: "l2", aircraftId: ac.id, date: "2026-12-02", from: "KPOU", to: "KALB", totalHours: 1, pic: 1, dayLandings: 1 },
    ]);
    const totals = call("logbook-totals", ctxA);
    assert.equal(totals.result.totalHours, 1); assert.ok(totals.result.excludedInvalidEntries >= 1);
    const dash = call("dashboard-summary", ctxA);
    assert.equal(dash.result.totalHours, 1); assert.ok(dash.result.excludedInvalidLogbook >= 1);
    ac.cruiseKts = 999999;
    const fuel = call("fuel-stops-calc", ctxA, { aircraftId: ac.id, totalDistanceNm: 6000, reserveGal: 5 });
    assert.ok(!fuel.ok || fuel.result.status === "NOT_COMPUTED", JSON.stringify(fuel.result || fuel));
    globalThis.fetch = async () => ({ ok: true, json: async () => [null] });
    const tfr = await call("airspace-tfrs", ctxA, {});
    assert.equal(tfr.ok, false); assert.doesNotMatch(tfr.error || "", /TypeError|Cannot read/);
    const plates = await call("approach-plates", ctxA, { apt: "KPOU" });
    assert.equal(plates.ok, false);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ edition: "not-a-list" }) });
    const chart = await call("chart-catalog", ctxA, {});
    assert.match(chart.result.note || "", /unavailable|malformed/i);
    assert.equal(call("kneeboard-import", ctxA, { kind: "concord-aviation-kneeboard", records: [] }).ok, false);
  });
});

describe("cure4 — pass4 P2s: fuel truth, malformed values, ghost refs", () => {
  const art = (name, data) => ACTIONS.get(name)(ctxA, { id: null, data, meta: {} }, {});
  const coordsFetch = async (url) => {
    const id = String(url).includes("KLAX") ? "KLAX" : "KPOU";
    const co = id === "KLAX" ? [33.9, -118.4] : [41.6, -73.9];
    return { ok: true, json: async () => ({ [id]: [{ facility_name: id, latitude_decimal: co[0], longitude_decimal: co[1] }] }) };
  };

  it("filing and plan name insufficient fuel and fuel past capacity", async () => {
    const ac = seedAircraft(ctxA, { fuelCapacityGal: 50 });
    globalThis.fetch = coordsFetch;
    const low = (await call("plan-create", ctxA, { from: "KPOU", to: "KLAX", aircraftId: ac.id, altitude: 5500, tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 5 })).result.plan;
    assert.ok((low.fuelIssues || []).some((s) => /insufficient fuel/i.test(s)), JSON.stringify(low));
    const f = call("plan-file", ctxA, { planId: low.id, flightRules: "VFR", departureTime: "1800Z", pilotName: "T", soulsOnBoard: 1 });
    assert.ok(f.result.filing.validationIssues.some((s) => /insufficient fuel/i.test(s)), JSON.stringify(f.result.filing.validationIssues));
    const over = (await call("plan-create", ctxA, { from: "KPOU", to: "KLAX", aircraftId: ac.id, altitude: 5500, tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 9999 })).result.plan;
    assert.ok((over.fuelIssues || []).some((s) => /capacity/i.test(s)), JSON.stringify(over.fuelIssues));
    const f2 = call("plan-file", ctxA, { planId: over.id, flightRules: "VFR", departureTime: "1800Z", pilotName: "T", soulsOnBoard: 1 });
    assert.ok(f2.result.filing.validationIssues.some((s) => /capacity/i.test(s)));
    // Sufficient fuel within capacity names no fuel issue.
    const okPlan = (await call("plan-create", ctxA, { from: "KPOU", to: "KLAX", aircraftId: ac.id, altitude: 5500, tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 50 })).result.plan;
    assert.ok(!(okPlan.fuelIssues || []).some((s) => /capacity/i.test(s)));
  });

  it("airport garbage/impossible freq and coords named unavailable", async () => {
    const airportWith = (freq, main) => async (url) => {
      const u = String(url);
      if (u.includes("frequencies")) return { ok: true, json: async () => ({ KPOU: freq }) };
      if (u.includes("runways")) return { ok: true, json: async () => ({ KPOU: [{ id: "6/24", length: 5000 }] }) };
      return { ok: true, json: async () => ({ KPOU: [main] }) };
    };
    const main = { facility_name: "X", latitude_decimal: 41.6, longitude_decimal: -73.9 };
    globalThis.fetch = airportWith([{ freq_use: "tower", freq: "banana" }], main);
    let r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.ok(r.result.unavailableParts.includes("frequencies") && r.result.airport.frequencies.tower !== "banana", JSON.stringify(r.result));
    globalThis.fetch = airportWith([{ freq_use: "tower", freq: 999.999 }], main);
    r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.ok(r.result.unavailableParts.includes("frequencies"));
    globalThis.fetch = airportWith([{ freq_use: "tower", freq: "121.9" }], { ...main, latitude_decimal: 91 });
    r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.ok(r.result.unavailableParts.includes("coordinates") && r.result.note, JSON.stringify(r.result));
    globalThis.fetch = airportWith([{ freq_use: "tower", freq: "121.9" }], main);
    r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.equal(r.result.airport.frequencies.tower, "121.9");
    assert.deepEqual(r.result.unavailableParts, []);
  });

  it("weatherCheck garbage/impossible wind, temp, altimeter named invalid", () => {
    const r = art("weatherCheck", { ceiling: 5000, visibility: 10, windDirection: "abc", windSpeed: "fast", temperature: "hot", altimeter: "banana" });
    for (const k of ["windDirection", "windSpeed", "temperature", "altimeter"]) assert.ok(r.result.invalidInputs.includes(k), k + JSON.stringify(r.result.invalidInputs));
    const r2 = art("weatherCheck", { ceiling: 5000, visibility: 10, windDirection: 720, windSpeed: -5, windGust: "gusty", dewpoint: 999 });
    for (const k of ["windDirection", "windSpeed", "windGust", "dewpoint"]) assert.ok(r2.result.invalidInputs.includes(k), k);
    const ok = art("weatherCheck", { ceiling: 5000, visibility: 10, windDirection: 180, windSpeed: 10, temperature: 20, dewpoint: 10, altimeter: 29.92 });
    assert.deepEqual(ok.result.invalidInputs, []);
    assert.equal(ok.result.wind, "18010KT");
  });

  it("aircraft-delete refuses ghost refs; filing refuses ghost; export roundtrips", async () => {
    const ac = seedAircraft();
    const plan = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", aircraftId: ac.id })).result.plan;
    call("logbook-add", ctxA, { aircraftId: ac.id, date: "2026-12-01", from: "KPOU", to: "KALB", totalHours: 1 });
    const del = call("aircraft-delete", ctxA, { id: ac.id });
    assert.equal(del.ok, false, JSON.stringify(del));
    assert.match(del.error, /plan|logbook/i);
    assert.equal(call("aircraft-list", ctxA).result.aircraft.length, 1);
    const ex = call("kneeboard-export", ctxA).result.export;
    const imp = call("kneeboard-import", ctxB, ex);
    assert.equal(imp.result.invalid.plans, 0); assert.equal(imp.result.invalid.logbook, 0);
    // Legacy ghost (seeded past delete): filing refuses, export excludes+named.
    const s = globalThis._concordSTATE.aviationLens;
    s.aircraft.set("user_a", []);
    const f = call("plan-file", ctxA, { planId: plan.id, flightRules: "VFR", departureTime: "1800Z", pilotName: "T", soulsOnBoard: 1 });
    assert.equal(f.ok, false, JSON.stringify(f));
    const ex2 = call("kneeboard-export", ctxA).result.export;
    assert.equal(ex2.records.plans.length, 0); assert.equal(ex2.records.logbook.length, 0);
    assert.ok(ex2.excludedGhostReferences.plans >= 1 && ex2.excludedGhostReferences.logbook >= 1, JSON.stringify(ex2.excludedGhostReferences));
    const imp2 = call("kneeboard-import", ctxB, ex2);
    assert.equal(imp2.result.invalid.plans, 0); assert.equal(imp2.result.invalid.logbook, 0);
    // Unreferenced aircraft still deletes.
    const ac2 = seedAircraft(ctxA, { tail: "NTEST2" });
    assert.equal(call("aircraft-delete", ctxA, { id: ac2.id }).ok, true);
  });

  it("approach-plates malformed payload never reads as no procedures", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ charts: [{ chart_name: "ILS RWY 6", pdf_name: "x.pdf" }, null] }) });
    let r = await call("approach-plates", ctxA, { apt: "KPOU" });
    assert.ok(r.ok || !/no published/i.test(r.error || ""), JSON.stringify(r));
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ charts: "notalist" }) });
    r = await call("approach-plates", ctxA, { apt: "KPOU" });
    assert.ok(r.ok || !/no published/i.test(r.error || ""), JSON.stringify(r));
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ KPOU: [] }) });
    r = await call("approach-plates", ctxA, { apt: "KPOU" });
    assert.match(r.error || "", /no published/i);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ KPOU: [{ chart_name: "ILS RWY 6", pdf_path: "x.pdf" }] }) });
    r = await call("approach-plates", ctxA, { apt: "KPOU" });
    assert.equal(r.ok, true); assert.equal(r.result.total, 1);
  });

  it("route-advisor garbage waypoint refuses; valid waypoint is in the route", () => {
    assert.equal(call("route-advisor", ctxA, { from: "KPOU", to: "KALB", waypoints: ["!!"] }).ok, false);
    assert.equal(call("route-advisor", ctxA, { from: "KPOU", to: "KALB", waypoints: "KSYR" }).ok, false);
    const ok = call("route-advisor", ctxA, { from: "KPOU", to: "KALB", waypoints: ["KSYR"] });
    assert.equal(ok.ok, true);
    assert.ok(ok.result.suggestions.some((s) => s.route.join(">") === "KPOU>KSYR>KALB"), JSON.stringify(ok.result.suggestions));
  });

  it("residue: METAR visib, briefing rawOb type, track teleport", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ icaoId: "KPOU", rawOb: "KPOU 011200Z 18010KT 10SM CLR 0/M5 A2992", temp: 0, visib: "banana", clouds: [{ cover: "CLR", base: null }] }] });
    let r = await call("weather-metar", ctxA, { ids: ["KPOU"] });
    assert.ok(!r.ok || r.result.reports[0].visibilityMi !== "banana", JSON.stringify(r));
    globalThis.fetch = async (url) => String(url).includes("/metar")
      ? { ok: true, json: async () => [{ icaoId: "KPOU", rawOb: 12345 }] }
      : { ok: true, json: async () => [] };
    const b = await call("briefing-graphical", ctxA, { icaos: ["KPOU"] });
    assert.ok(!b.ok || typeof b.result.metars?.[0]?.rawOb === "string" || (b.result.unavailable || []).includes("metars"), JSON.stringify(b.result));
    assert.ok(!JSON.stringify(b.result || {}).includes("12345"));
    const ac = seedAircraft();
    const tr = call("track-logs-start", ctxA, { aircraftId: ac.id, from: "KPOU", to: "KALB" }).result.track;
    assert.equal(call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.6, lng: -73.9, altitudeFt: 3000, groundSpeedKts: 110 }).ok, true);
    const jump = call("track-logs-append", ctxA, { trackId: tr.id, lat: -41.6, lng: 106.1, altitudeFt: 3000, groundSpeedKts: 110 });
    assert.equal(jump.ok, false, JSON.stringify(jump.result?.track?.totalDistanceNm));
    assert.match(jump.error, /teleport|implied|distance/i);
    const near = call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.601, lng: -73.9, altitudeFt: 3000, groundSpeedKts: 110 });
    assert.equal(near.ok, true, JSON.stringify(near));
  });
});

describe("cure5 — pass5 P2s: route legs, cumulative teleport, timestamps, freq use", () => {
  const art5 = (name, data) => ACTIONS.get(name)(ctxA, { id: null, data, meta: {} }, {});
  const routeFetch = async (url) => {
    const coords = { KPOU: [41.6, -73.9], KALB: [42.7, -73.8], KLAX: [33.9, -118.4] };
    const id = Object.keys(coords).find((k) => String(url).includes(k)) || "KPOU";
    return { ok: true, json: async () => ({ [id]: [{ facility_name: id, latitude_decimal: coords[id][0], longitude_decimal: coords[id][1] }] }) };
  };

  it("waypoint legs enter distance/ETE/burn; capacity-unrecorded fuel named", async () => {
    const ac = seedAircraft(ctxA, { fuelCapacityGal: 5000 });
    globalThis.fetch = routeFetch;
    const p = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", waypoints: ["KLAX"], aircraftId: ac.id, altitude: 5500, tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 20 })).result.plan;
    assert.ok(p.distance_nm > 4000, JSON.stringify(p));
    assert.ok(p.ete_minutes > 2000 && p.estFuelBurn_gal > 300, JSON.stringify(p));
    assert.ok(p.fuelIssues.some((s) => /insufficient fuel/i.test(s)), JSON.stringify(p.fuelIssues));
    const f = call("plan-file", ctxA, { planId: p.id, flightRules: "VFR", departureTime: "1800Z", pilotName: "T", soulsOnBoard: 1 });
    assert.ok(f.result.filing.validationIssues.some((s) => /insufficient fuel/i.test(s)));
    // Unresolved waypoint: unchecked route named, never clean direct math.
    globalThis.fetch = async (url) => String(url).includes("KZZZ") ? { ok: false, status: 404, json: async () => ({}) } : routeFetch(url);
    const pu = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", waypoints: ["KZZZ"], aircraftId: ac.id, tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 500 })).result.plan;
    assert.ok(pu.fuelIssues.some((s) => /waypoint|unchecked|unresolved/i.test(s)), JSON.stringify(pu));
    // Capacity unrecorded (aircraft without capacity, and no aircraft): named.
    const ac2 = call("aircraft-add", ctxA, { tail: "NOCAP1", make: "C", model: "172", cruiseKts: 110, fuelBurnGph: 8 }).result.aircraft;
    globalThis.fetch = routeFetch;
    const p2 = (await call("plan-create", ctxA, { from: "KPOU", to: "KLAX", aircraftId: ac2.id, tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 9999 })).result.plan;
    assert.ok(p2.fuelIssues.some((s) => /capacity/i.test(s)), JSON.stringify(p2.fuelIssues));
    const f2 = call("plan-file", ctxA, { planId: p2.id, flightRules: "VFR", departureTime: "1800Z", pilotName: "T", soulsOnBoard: 1 });
    assert.ok(f2.result.filing.validationIssues.some((s) => /capacity/i.test(s)));
    const p3 = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", tas: 110, fuelBurnGph: 8, reserveMinutes: 45, fuelGallons: 9999 })).result.plan;
    assert.ok(p3.fuelIssues.some((s) => /capacity/i.test(s)), JSON.stringify(p3.fuelIssues));
  });

  it("chained teleport hops refuse on append and invalid on import", () => {
    const ac = seedAircraft();
    const tr = call("track-logs-start", ctxA, { aircraftId: ac.id, from: "KPOU", to: "KALB" }).result.track;
    assert.equal(call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.6, lng: -73.9 }).ok, true);
    let refused = 0;
    for (let i = 0; i < 6; i++) {
      const r = call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.6, lng: i % 2 ? -73.9 : -64 });
      if (!r.ok) refused++;
    }
    assert.ok(refused > 0, "chained 444nm hops must refuse");
    const ex = call("kneeboard-export", ctxA).result.export;
    const imp = call("kneeboard-import", ctxB, ex);
    assert.equal(imp.result.invalid.tracks, 0, "exported (refused-hop) track reimports clean");
    // Imported chained hops (small legs, cumulative teleport) invalid.
    const pts = [{ lat: 41.6, lng: -73.9, timestamp: "2026-12-01T10:00:00Z" }];
    for (let i = 0; i < 12; i++) pts.push({ lat: 41.6, lng: i % 2 ? -73.9 : -72.8, timestamp: `2026-12-01T10:00:${String(i + 1).padStart(2, "0")}Z` });
    const imp2 = call("kneeboard-import", ctxB, { kind: "concord-aviation-kneeboard", records: {
      aircraft: [{ id: "ac_tp5", tail: "NTP5", make: "C", model: "172" }],
      tracks: [{ id: "trk_tp5", aircraftId: "ac_tp5", startedAt: "2026-12-01T10:00:00Z", endedAt: "2026-12-01T10:01:00Z", points: pts }],
    } });
    assert.equal(imp2.result.invalid.tracks, 1, JSON.stringify(imp2.result));
    // Legit timed track still imports.
    const imp3 = call("kneeboard-import", ctxB, { kind: "concord-aviation-kneeboard", records: {
      aircraft: [{ id: "ac_ok5", tail: "NOK5", make: "C", model: "172" }],
      tracks: [{ id: "trk_ok5", aircraftId: "ac_ok5", startedAt: "2026-12-01T10:00:00Z", endedAt: "2026-12-01T12:00:00Z", points: [
        { lat: 41.6, lng: -73.9, timestamp: "2026-12-01T10:00:00Z" },
        { lat: 42.7, lng: -73.8, timestamp: "2026-12-01T11:00:00Z" },
      ] }],
    } });
    assert.equal(imp3.result.added.tracks, 1, JSON.stringify(imp3.result));
  });

  it("garbage timestamps and impossible METAR relations null + named", async () => {
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ icaoId: "KPOU", rawOb: "KPOU 301753Z 27010KT 10SM CLR 10/05 A2992", reportTime: "banana", temp: 10, dewp: 20, wdir: 270, wspd: 10, wgst: 5, altim: 1013, visib: 10, clouds: [{ cover: "CLR", base: null }] }] });
    let r = await call("weather-metar", ctxA, { ids: "KPOU" });
    const rep = r.result.reports[0];
    assert.equal(rep.reportTime, null); assert.ok(rep.invalidFields.includes("reportTime"), JSON.stringify(rep));
    assert.equal(rep.dewpC, null); assert.ok(rep.invalidFields.includes("dewp"), JSON.stringify(rep.invalidFields));
    assert.equal(rep.windGust, null); assert.ok(rep.invalidFields.includes("wgst"), JSON.stringify(rep.invalidFields));
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ icaoId: "KPOU", rawTAF: "TAF x", issueTime: "banana", validTimeFrom: "banana", validTimeTo: 42 }] });
    r = await call("weather-taf", ctxA, { ids: "KPOU" });
    const fc = r.result.forecasts[0];
    assert.equal(fc.issueTime, null); assert.equal(fc.validTimeFrom, null); assert.equal(fc.validTimeTo, null);
    assert.ok(fc.invalidFields.length >= 3, JSON.stringify(fc));
    const w = art5("weatherCheck", { ceiling: 5000, visibility: 10, observedAt: "banana" });
    assert.ok(w.result.invalidInputs.includes("observedAt"), JSON.stringify(w.result));
    assert.equal(w.result.observedAt, null);
  });

  it("airport freq_use and band-by-use validated", async () => {
    const airportWith = (freq) => async (url) => {
      const u = String(url);
      if (u.includes("frequencies")) return { ok: true, json: async () => ({ KPOU: freq }) };
      if (u.includes("runways")) return { ok: true, json: async () => ({ KPOU: [{ id: "6/24", length: 5000 }] }) };
      return { ok: true, json: async () => ({ KPOU: [{ facility_name: "X", latitude_decimal: 41.6, longitude_decimal: -73.9 }] }) };
    };
    for (const freq of [[{ freq_use: "", freq: 121.9 }], [{ freq_use: "banana", freq: 121.9 }], [{ freq_use: "tower", freq: 108.0 }], [{ freq_use: "tower", freq: 400 }], [{ freq_use: "atis", freq: 112.5 }]]) {
      globalThis.fetch = airportWith(freq);
      const r = await call("airport-lookup", ctxA, { ident: "KPOU" });
      assert.ok(r.result.unavailableParts.includes("frequencies"), JSON.stringify(freq) + JSON.stringify(r.result));
      assert.notEqual(r.result.airport.frequencies.tower, "108");
    }
    globalThis.fetch = airportWith([{ freq_use: "tower", freq: "257.8" }, { freq_use: "CTAF", freq: "122.8" }, { freq_use: "UNICOM", freq: "122.95" }]);
    const ok = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.deepEqual(ok.result.unavailableParts, [], JSON.stringify(ok.result));
    assert.equal(ok.result.airport.frequencies.tower, "257.8");
    assert.equal(ok.result.airport.frequencies.ctaf, "122.8");
  });

  it("residue: plan-delete ghost filing, advisor unverified, plates pdf_name", async () => {
    const ac = seedAircraft();
    const plan = (await call("plan-create", ctxA, { from: "KPOU", to: "KALB", aircraftId: ac.id })).result.plan;
    call("plan-file", ctxA, { planId: plan.id, flightRules: "VFR", departureTime: "1800Z", pilotName: "T", soulsOnBoard: 1 });
    const del = await call("plan-delete", ctxA, { id: plan.id });
    assert.ok(!del.ok || /filing/i.test(JSON.stringify(del.result)), JSON.stringify(del));
    const filings = call("plan-filings-list", ctxA).result.filings;
    if (del.ok && filings.length) assert.equal(filings[0].planRecordPresent, false, JSON.stringify(filings));
    const adv = call("route-advisor", ctxA, { from: "KPOU", to: "KALB", waypoints: ["KZZZ"] });
    assert.match(JSON.stringify(adv.result), /unverif/i);
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ chart_name: "ILS", pdf_name: "x.pdf" }] });
    const pl = await call("approach-plates", ctxA, { apt: "KPOU" });
    assert.ok(!pl.ok || pl.result.charts[0].cycle !== "x.pdf", JSON.stringify(pl.result || pl));
    assert.equal(pl.result.charts[0].pdfName, "x.pdf");
  });
});

describe("cure6 — pass6 P2s: sub-500 teleport floor, approach comm band, guard freq", () => {
  const mkImport = (pts, id) => ({ kind: "concord-aviation-kneeboard", records: {
    aircraft: [{ id: `ac_${id}`, tail: `N${id.toUpperCase()}6`, make: "C", model: "172" }],
    tracks: [{ id: `trk_${id}`, aircraftId: `ac_${id}`, startedAt: "2026-12-01T10:00:00Z", endedAt: "2026-12-01T14:00:00Z", points: pts }],
  } });
  const pt = (lng, ts) => ({ lat: 41.6, lng, timestamp: ts });

  it("485 nm same-second and 485 nm/60s refuse on append and invalid on import; short/timed legs work", () => {
    // Import: claimed flight times — sub-500 teleport counts invalid.
    assert.equal(call("kneeboard-import", ctxB, mkImport([pt(-73.9, "2026-12-01T10:00:00Z"), pt(-63.1, "2026-12-01T10:00:00Z")], "a6")).result.invalid.tracks, 1);
    assert.equal(call("kneeboard-import", ctxB, mkImport([pt(-73.9, "2026-12-01T10:00:00Z"), pt(-63.1, "2026-12-01T10:01:00Z")], "b6")).result.invalid.tracks, 1);
    // Just over the lowered floor, same second: still a teleport.
    assert.equal(call("kneeboard-import", ctxB, mkImport([pt(-73.9, "2026-12-01T10:00:00Z"), pt(-72.5, "2026-12-01T10:00:00Z")], "c6")).result.invalid.tracks, 1);
    // Chained short hops accumulating past the floor in seconds: invalid.
    const hops = [pt(-73.9, "2026-12-01T10:00:00Z"), pt(-73.2, "2026-12-01T10:00:01Z"), pt(-72.5, "2026-12-01T10:00:02Z")];
    const hopsImp = call("kneeboard-import", ctxB, mkImport(hops, "d6"));
    assert.equal(hopsImp.result.invalid.tracks, 1, JSON.stringify(hopsImp.result));
    // Legit timed 485 nm leg (3 h) imports; short timed leg imports.
    assert.equal(call("kneeboard-import", ctxB, mkImport([pt(-73.9, "2026-12-01T10:00:00Z"), pt(-63.1, "2026-12-01T13:00:00Z")], "e6")).result.added.tracks, 1);
    assert.equal(call("kneeboard-import", ctxB, mkImport([pt(-73.9, "2026-12-01T10:00:00Z"), pt(-73.8, "2026-12-01T10:05:00Z")], "f6")).result.added.tracks, 1);
    // Append: 485 nm instant refuses by name, distance unchanged;
    // short operator-entered leg still appends.
    const ac = seedAircraft();
    const tr = call("track-logs-start", ctxA, { aircraftId: ac.id, from: "KPOU", to: "KALB" }).result.track;
    assert.equal(call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.6, lng: -73.9 }).ok, true);
    const jump = call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.6, lng: -63.1 });
    assert.equal(jump.ok, false, JSON.stringify(jump));
    assert.match(jump.error, /teleport/i);
    const listed = call("track-logs-list", ctxA).result.tracks.find((t) => t.id === tr.id);
    assert.equal(listed.totalDistanceNm, 0);
    assert.equal(listed.points.length, 1);
    const short = call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.9, lng: -73.9 });
    assert.equal(short.ok, true, JSON.stringify(short));
    assert.ok(short.result.track.totalDistanceNm > 17 && short.result.track.totalDistanceNm < 19);
  });

  it("approach/departure are comm-band only; guard frequencies never sourced as a use", async () => {
    const airportWith = (freq) => async (url) => {
      const u = String(url);
      if (u.includes("frequencies")) return { ok: true, json: async () => ({ KPOU: freq }) };
      if (u.includes("runways")) return { ok: true, json: async () => ({ KPOU: [{ id: "6/24", length: 5000 }] }) };
      return { ok: true, json: async () => ({ KPOU: [{ facility_name: "X", latitude_decimal: 41.6, longitude_decimal: -73.9 }] }) };
    };
    for (const freq of [
      [{ freq_use: "approach", freq: 108.0 }],
      [{ freq_use: "departure", freq: 112.5 }],
      [{ freq_use: "approach", freq: 117.95 }],
      [{ freq_use: "tower", freq: 121.5 }],
      [{ freq_use: "approach", freq: 121.5 }],
      [{ freq_use: "ctaf", freq: 121.5 }],
      [{ freq_use: "tower", freq: 243.0 }],
      [{ freq_use: "departure", freq: 243.0 }],
    ]) {
      globalThis.fetch = airportWith(freq);
      const r = await call("airport-lookup", ctxA, { ident: "KPOU" });
      assert.ok(r.result.unavailableParts.includes("frequencies"), JSON.stringify(freq) + JSON.stringify(r.result));
      assert.notEqual(r.result.airport.frequencies.approach, "108");
      assert.notEqual(r.result.airport.frequencies.tower, "121.5");
      assert.notEqual(r.result.airport.frequencies.tower, "243");
    }
    // Real comm/UHF approach+departure and nav-band VOR stay sourced.
    globalThis.fetch = airportWith([
      { freq_use: "approach", freq: 124.5 },
      { freq_use: "departure", freq: 257.8 },
      { freq_use: "VOR", freq: 112.5 },
      { freq_use: "tower", freq: 121.9 },
    ]);
    const ok = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.deepEqual(ok.result.unavailableParts, [], JSON.stringify(ok.result));
    assert.ok(ok.result.airport.frequencies.approach.includes("124.5"), JSON.stringify(ok.result.airport.frequencies));
    assert.ok(ok.result.airport.frequencies.approach.includes("257.8"), JSON.stringify(ok.result.airport.frequencies));
    assert.equal(ok.result.airport.frequencies.nav, "112.5");
    assert.equal(ok.result.airport.frequencies.tower, "121.9");
  });
});

describe("cure7 — pass7 P2s: track window/future, off-channel freq grid, no-tz + freq normalize residue", () => {
  const pt = (lng, ts) => ({ lat: 41.6, lng, timestamp: ts });
  const T0 = "2026-12-01T10:00:00Z";
  let seq7 = 0;
  const imp7 = (pts, extra = {}) => {
    const id = `w${++seq7}`;
    const ctx = { actor: { userId: `user_${id}` }, userId: `user_${id}` };
    const r = call("kneeboard-import", ctx, { kind: "concord-aviation-kneeboard", records: {
      aircraft: [{ id: `ac_${id}`, tail: `N${id.toUpperCase()}7`, make: "C", model: "172" }],
      tracks: [{ id: `trk_${id}`, aircraftId: `ac_${id}`, startedAt: T0, endedAt: "2026-12-01T14:00:00Z", points: pts, ...extra }],
    } });
    return { r, ctx, board: call("kneeboard-board", ctx).result };
  };

  it("track points outside [startedAt, endedAt] and future tracks count invalid on import, never board", () => {
    // 485 nm with points 3 h apart but endedAt 1 min after start:
    // not 485 nm in durationMin 1 on any surface.
    const after = imp7([pt(-73.9, T0), pt(-63.1, "2026-12-01T13:00:00Z")], { endedAt: "2026-12-01T10:01:00Z" });
    assert.equal(after.r.result.invalid.tracks, 1, JSON.stringify(after.r.result));
    assert.equal(after.board.counts.tracks, 0);
    // Points a day before startedAt, and 1 s outside either bound.
    assert.equal(imp7([pt(-73.9, "2026-11-30T10:00:00Z"), pt(-63.1, "2026-11-30T13:00:00Z")]).r.result.invalid.tracks, 1);
    assert.equal(imp7([pt(-73.9, "2026-12-01T09:59:59Z"), pt(-73.8, T0)]).r.result.invalid.tracks, 1);
    assert.equal(imp7([pt(-73.9, "2026-12-01T13:59:00Z"), pt(-73.8, "2026-12-01T14:00:01Z")]).r.result.invalid.tracks, 1);
    // One bound only: the present bound still binds.
    assert.equal(imp7([pt(-73.9, "2026-12-01T09:00:00Z")], { endedAt: null }).r.result.invalid.tracks, 1);
    assert.equal(imp7([pt(-73.9, "2026-12-01T15:00:00Z")], { startedAt: null }).r.result.invalid.tracks, 1);
    // Wholly future track, future start with no points, future end
    // over past points, future point with no window: all invalid,
    // like future logbook/currency.
    assert.equal(imp7([pt(-73.9, "2030-12-01T10:00:00Z"), pt(-63.1, "2030-12-01T13:00:00Z")],
      { startedAt: "2030-12-01T10:00:00Z", endedAt: "2030-12-01T14:00:00Z" }).r.result.invalid.tracks, 1);
    assert.equal(imp7([], { startedAt: "2030-12-01T10:00:00Z", endedAt: null }).r.result.invalid.tracks, 1);
    assert.equal(imp7([pt(-73.9, T0)], { endedAt: "2030-12-01T14:00:00Z" }).r.result.invalid.tracks, 1);
    assert.equal(imp7([pt(-73.9, "2030-12-01T10:00:00Z")], { startedAt: null, endedAt: null }).r.result.invalid.tracks, 1);
    // Exactly on the bounds is inside: 485 nm in 3 h boards whole.
    const exact = imp7([pt(-73.9, T0), pt(-63.1, "2026-12-01T13:00:00Z")], { endedAt: "2026-12-01T13:00:00Z" });
    assert.equal(exact.r.result.added.tracks, 1, JSON.stringify(exact.r.result));
    assert.equal(exact.board.tracks[0].totalDistanceNm, 485);
    assert.equal(exact.board.tracks[0].durationMin, 180);
    // Offset window is the same instant window (05:00-05:00 = 10:00Z).
    assert.equal(imp7([pt(-73.9, T0), pt(-73.8, "2026-12-01T10:05:00Z")],
      { startedAt: "2026-12-01T05:00:00-05:00", endedAt: "2026-12-01T09:00:00-05:00" }).r.result.added.tracks, 1);
    // No window at all, past points: still a valid recorded track.
    assert.equal(imp7([pt(-73.9, T0), pt(-73.8, "2026-12-01T10:05:00Z")],
      { startedAt: null, endedAt: null }).r.result.added.tracks, 1);
    // The named <=50 nm short-leg allowance is kept, inside window.
    assert.equal(imp7([pt(-73.9, T0), pt(-72.79, T0)]).r.result.added.tracks, 1);
    // Stored window-poisoned track: excluded/named on board, list,
    // dashboard and export; EFIS refuses whole.
    const ac = seedAircraft();
    const tr = call("track-logs-start", ctxA, { aircraftId: ac.id }).result.track;
    const stored = globalThis._concordSTATE.aviationLens.trackLogs.get("user_a").find((t) => t.id === tr.id);
    stored.startedAt = T0; stored.endedAt = "2026-12-01T10:01:00Z";
    stored.points = [
      { lat: 41.6, lng: -73.9, altitudeFt: 3000, groundSpeedKts: 110, heading: 90, timestamp: T0 },
      { lat: 41.6, lng: -63.1, altitudeFt: 3000, groundSpeedKts: 110, heading: 90, timestamp: "2026-12-01T13:00:00Z" },
    ];
    const board = call("kneeboard-board", ctxA).result;
    assert.equal(board.counts.tracks, 0);
    assert.equal(board.counts.excludedInvalidTracks, 1);
    assert.equal(call("track-logs-list", ctxA).result.excludedInvalidTracks, 1);
    assert.equal(call("dashboard-summary", ctxA).result.excludedInvalidTracks, 1);
    assert.equal(call("kneeboard-export", ctxA).result.export.records.tracks.length, 0);
    assert.equal(call("efis-snapshot", ctxA, { trackId: tr.id }).ok, false);
    // Open future-started stored track: append and end refuse whole,
    // nothing appended, not ended over a future start.
    stored.startedAt = "2030-12-01T10:00:00Z"; stored.endedAt = null; stored.points = [];
    assert.equal(call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.6, lng: -73.9 }).ok, false);
    assert.equal(stored.points.length, 0);
    assert.equal(call("track-logs-end", ctxA, { trackId: tr.id }).ok, false);
    assert.equal(stored.endedAt, null);
    // Open stored track with future points: append/end/EFIS refuse.
    stored.startedAt = T0;
    stored.points = [
      { lat: 41.6, lng: -73.9, altitudeFt: 3000, groundSpeedKts: 110, heading: 90, timestamp: "2030-12-01T10:00:00Z" },
      { lat: 41.6, lng: -73.8, altitudeFt: 3000, groundSpeedKts: 110, heading: 90, timestamp: "2030-12-01T10:05:00Z" },
    ];
    assert.equal(call("track-logs-append", ctxA, { trackId: tr.id, lat: 41.6, lng: -73.9 }).ok, false);
    assert.equal(call("track-logs-end", ctxA, { trackId: tr.id }).ok, false);
    assert.equal(call("efis-snapshot", ctxA, { trackId: tr.id }).ok, false);
    assert.equal(call("kneeboard-board", ctxA).result.counts.excludedInvalidTracks, 1);
  });

  it("a date/time with a clock but no timezone refuses/names everywhere, never server-local", async () => {
    // Naive point timestamp: invalid whatever the server timezone.
    assert.equal(imp7([pt(-73.9, T0), pt(-63.1, "2026-12-01T10:01:00")]).r.result.invalid.tracks, 1);
    assert.equal(imp7([pt(-73.9, T0)], { startedAt: "2026-12-01T10:00:00" }).r.result.invalid.tracks, 1);
    assert.equal(imp7([pt(-73.9, T0)], { endedAt: "2026-12-01T14:00:00" }).r.result.invalid.tracks, 1);
    // Naive plan departure refuses by name, nothing stored.
    const dep = await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "saved", departureAt: "2030-01-15T12:00:00" });
    assert.equal(dep.ok, false, JSON.stringify(dep));
    assert.match(dep.error, /departureAt/);
    // Offset departure is a real instant and still files.
    const okDep = await call("plan-create", ctxA, { from: "KPOU", to: "KALB", status: "saved", departureAt: "2030-01-15T07:00:00-05:00" });
    assert.equal(okDep.ok, true, JSON.stringify(okDep));
    assert.equal(okDep.result.plan.departureAt, "2030-01-15T12:00:00.000Z");
    // Naive weather observation time is named invalid, read null.
    const wxArt = ACTIONS.get("weatherCheck")(ctxA,
      { id: "wx7", data: { ceiling: 5000, visibility: 10, observedAt: "2026-12-01T10:00:00" }, meta: {} },
      { ceiling: 5000, visibility: 10, observedAt: "2026-12-01T10:00:00" });
    assert.ok(wxArt.result.invalidInputs.includes("observedAt"), JSON.stringify(wxArt.result));
    assert.equal(wxArt.result.observedAt, null);
  });

  it("off-channel frequencies name unavailable (25 kHz comm/UHF, 50 kHz nav); forms normalize", async () => {
    const airportWith = (freq) => async (url) => {
      const u = String(url);
      if (u.includes("frequencies")) return { ok: true, json: async () => ({ KPOU: freq }) };
      if (u.includes("runways")) return { ok: true, json: async () => ({ KPOU: [{ id: "6/24", length: 5000 }] }) };
      return { ok: true, json: async () => ({ KPOU: [{ facility_name: "X", latitude_decimal: 41.6, longitude_decimal: -73.9 }] }) };
    };
    for (const [use, freq] of [
      ["tower", 121.501], ["approach", 124.501], ["nav", 112.501], ["tower", 257.801],
      ["atis", 118.001], ["ctaf", 122.801], ["ground", 121.8125], ["nav", 108.025],
      ["nav", 117.925], ["center", 350.001], ["fss", 122.201], ["awos", 132.551],
      ["unicom", 122.951], ["clearance", 121.851], ["departure", 124.701],
    ]) {
      globalThis.fetch = airportWith([{ freq_use: use, freq }]);
      const r = await call("airport-lookup", ctxA, { ident: "KPOU" });
      assert.ok(r.result.unavailableParts.includes("frequencies"), `${use} ${freq} ` + JSON.stringify(r.result.airport.frequencies));
      assert.ok(Object.values(r.result.airport.frequencies).every((v) => v === ""), `${use} ${freq} sourced`);
    }
    // On-grid edges and HF (assigned frequencies, no grid) source clean.
    for (const [use, freq, slot, shown] of [
      ["tower", 121.975, "tower", "121.975"], ["approach", 136.975, "approach", "136.975"],
      ["nav", 117.95, "nav", "117.95"], ["nav", 108.05, "nav", "108.05"],
      ["tower", 399.975, "tower", "399.975"], ["ground", 225.0, "ground", "225"],
      ["hf", 8.9, "hf", "8.9"], ["hf", 8.901, "hf", "8.901"],
    ]) {
      globalThis.fetch = airportWith([{ freq_use: use, freq }]);
      const r = await call("airport-lookup", ctxA, { ident: "KPOU" });
      assert.deepEqual(r.result.unavailableParts, [], `${use} ${freq} ` + JSON.stringify(r.result));
      assert.equal(r.result.airport.frequencies[slot], shown);
    }
    // String forms normalize for display and dedupe as one channel.
    globalThis.fetch = airportWith([{ freq_use: "tower", freq: "+121.9" }]);
    let r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.equal(r.result.airport.frequencies.tower, "121.9");
    globalThis.fetch = airportWith([
      { freq_use: "tower", freq: "121.900" }, { freq_use: "tower", freq: "+121.9" },
      { freq_use: "ground", freq: "0121.8" }, { freq_use: "hf", freq: "+8.900" },
    ]);
    r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.deepEqual(r.result.unavailableParts, [], JSON.stringify(r.result));
    assert.equal(r.result.airport.frequencies.tower, "121.9");
    assert.equal(r.result.airport.frequencies.ground, "121.8");
    assert.equal(r.result.airport.frequencies.hf, "8.9");
    // Valid + off-channel duplicate slot: named whole, never partial.
    globalThis.fetch = airportWith([{ freq_use: "tower", freq: 121.9 }, { freq_use: "tower", freq: 121.901 }]);
    r = await call("airport-lookup", ctxA, { ident: "KPOU" });
    assert.ok(r.result.unavailableParts.includes("frequencies"));
    assert.equal(r.result.airport.frequencies.tower, "");
  });
});
