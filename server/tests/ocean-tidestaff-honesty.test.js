// Ocean The Tide Staff honesty pins (approved look 2026-12-22 11:08 ET).
// Waterline only from NOAA observed readings, prediction dashed hilo
// interpolation labelled, gap agrees with series, no invented
// station/vessels/alert state, counts reconcile, import dedupes.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerOceanActions from "../domains/ocean.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`ocean.${name} not registered`);
  return await fn(ctx, { id: null, domain: "ocean", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerOceanActions(registerLensAction); });
const realFetch = globalThis.fetch;
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; delete process.env.AISHUB_USERNAME; });
afterEach(() => { globalThis.fetch = realFetch; });
const A = { actor: { userId: "staff-a" }, userId: "staff-a" };
const B = { actor: { userId: "staff-b" }, userId: "staff-b" };
const WHEN = "2026-12-24T12:00:00.000Z";

function mockNoaa() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("product=predictions")) {
      return { ok: true, json: async () => ({ predictions: [
        { t: "2026-12-24 06:00", v: "0.500", type: "L" },
        { t: "2026-12-24 12:18", v: "2.800", type: "H" },
        { t: "2026-12-24 18:30", v: "0.400", type: "L" },
        { t: "2026-12-25 00:40", v: "2.900", type: "H" },
      ] }) };
    }
    if (u.includes("product=water_level")) {
      return { ok: true, json: async () => ({ data: [
        { t: "2026-12-24 11:48", v: "2.850", s: "0.01", f: "0,0" },
        { t: "2026-12-24 11:54", v: "2.920", s: "0.01", f: "0,0" },
        { t: "2026-12-24 12:00", v: "3.000", s: "0.01", f: "0,0" },
        { t: "2026-12-24 13:00", v: "3.500", s: "0.01", f: "0,0" },
      ] }) };
    }
    throw new Error("unexpected fetch " + u);
  };
}

describe("ocean tide staff honesty", () => {
  it("board: no invented station/vessels, counts reconcile, isolation", async () => {
    const spot = (await call("spot-add", A, { name: "Harbour TEST", kind: "surf", lat: 42.36, lon: -71.05, stationId: "8443970" })).result.spot;
    await call("session-log", A, { spotId: spot.id, date: "2026-12-23", waveHeightM: 1.2, rating: 4, notes: "TEST session" });
    await call("tide-alert-add", A, { stationId: "8443970", stationName: "Boston TEST", tideType: "high", leadMinutes: 60 });
    const b = (await call("staff-board", A, {})).result;
    assert.equal(b.counts.spots, 1);
    assert.equal(b.counts.sessions, 1);
    assert.equal(b.counts.alerts, 1);
    assert.equal(b.spots[0].sessionCount, 1);
    assert.equal(b.aisConfigured, false);
    assert.doesNotMatch(JSON.stringify(b), /Port Isaac|12 vessels|9455517/i);
    assert.match(b.note, /no station|choose.*station|AIS/i);
    assert.equal((await call("staff-board", B, {})).result.counts.spots, 0);
  });

  it("staff tide: observed only to now, gap agrees, next high/low, source labelled", async () => {
    mockNoaa();
    const r = await call("staff-tide", A, { stationId: "8443970", units: "metric", when: WHEN });
    assert.equal(r.ok, true, JSON.stringify(r));
    const t = r.result;
    assert.equal(t.stationId, "8443970");
    assert.equal(t.datum, "MLLW");
    assert.match(t.source, /NOAA/i);
    assert.equal(t.latestObserved.height, 3.0);
    assert.ok(t.observed.every((x) => x.time <= WHEN), "no future observed points");
    assert.ok(t.predictedAtLatest > 2.6 && t.predictedAtLatest < 2.85, `interp ${t.predictedAtLatest}`);
    assert.ok(Math.abs(t.gap - (t.latestObserved.height - t.predictedAtLatest)) < 0.011, "gap agrees with series");
    assert.equal(t.nextHigh.height, 2.8);
    assert.equal(t.nextLow.height, 0.4);
    assert.match(t.basis, /interpolat|high\/low/i);
  });

  it("staff tide unavailable: plain refusal, no heights invented", async () => {
    globalThis.fetch = async () => { throw new Error("connect ECONNREFUSED 10.0.0.1"); };
    const r = await call("staff-tide", A, { stationId: "8443970", when: WHEN });
    assert.equal(r.ok, false);
    assert.match(r.message || r.error, /NOAA.*unreachable|unavailable/i);
    assert.doesNotMatch(JSON.stringify(r), /10\.0\.0\.1|latestObserved|2\.8/);
    const noStation = await call("staff-tide", A, { when: WHEN });
    assert.equal(noStation.ok, false);
    assert.match(noStation.message || noStation.error, /station/i);
  });

  it("alert toggle agrees with board; export/import dedupe; calendar dedupe", async () => {
    const spot = (await call("spot-add", A, { name: "Pier TEST", kind: "fishing", lat: 41.7, lon: -73.9 })).result.spot;
    await call("session-log", A, { spotId: spot.id, date: "2026-12-23", rating: 5 });
    const alert = (await call("tide-alert-add", A, { stationId: "8443970", stationName: "Boston TEST", tideType: "both", leadMinutes: 30 })).result.alert;
    assert.equal(alert.enabled, true);
    const off = await call("staff-alert-toggle", A, { id: alert.id, enabled: false });
    assert.equal(off.result.alert.enabled, false);
    assert.equal((await call("staff-board", A, {})).result.alerts[0].enabled, false);
    const ex = await call("staff-export", A, {});
    assert.equal(JSON.parse(ex.result.content).kind, "concord-tidestaff-export");
    const imp1 = await call("staff-import", B, { content: ex.result.content });
    assert.equal(imp1.result.deduped, false);
    assert.equal(imp1.result.board.counts.spots, 1);
    assert.equal(imp1.result.board.counts.sessions, 1);
    assert.equal(imp1.result.board.alerts[0].enabled, false, "disabled state travels");
    const imp2 = await call("staff-import", B, { content: ex.result.content });
    assert.equal(imp2.result.deduped, true);
    assert.equal(imp2.result.board.counts.spots, 1);
    assert.equal((await call("staff-import", B, { content: "{no" })).ok, false);
    let created = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: "ev1" } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "ev1", title: "High tide Boston TEST", description: "x" }], total: 1 } })],
    ]);
    assert.equal((await call("staff-calendar", A, { title: "High tide TEST", start: "not-a-date" })).ok, false);
    const c1 = await call("staff-calendar", A, { title: "High tide Boston TEST", start: "2026-12-24T11:18:00.000Z", end: "2026-12-24T11:48:00.000Z" });
    assert.equal(c1.result.confirmed, true); assert.equal(created, 1);
    const c2 = await call("staff-calendar", A, { title: "High tide Boston TEST", start: "2026-12-24T11:18:00.000Z", end: "2026-12-24T11:48:00.000Z" });
    assert.equal(c2.result.deduped, true); assert.equal(created, 1);
  });

  it("alert check parses NOAA GMT hilo times and computes notify", async () => {
    const future = new Date(Date.now() + 3 * 3600000);
    const past = new Date(Date.now() - 3600000);
    const fmt = (d) => d.toISOString().slice(0, 16).replace("T", " ");
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ predictions: [
      { t: fmt(past), v: "0.500", type: "L" },
      { t: fmt(future), v: "2.800", type: "H" },
    ] }) });
    await call("tide-alert-add", A, { stationId: "8443970", stationName: "Boston TEST", tideType: "high", leadMinutes: 60 });
    const r = await call("tide-alerts-check", A, {});
    assert.equal(r.ok, true, JSON.stringify(r));
    const row = r.result.alerts[0];
    assert.ok(row.nextTide, JSON.stringify(row));
    assert.equal(row.nextTide.type, "high");
    assert.equal(row.nextTide.height, 2.8);
    assert.ok(Math.abs(Date.parse(row.nextTide.time) - Date.parse(row.notifyAt) - 3600000) < 1000,
      "notify = tide minus lead");
  });

  it("wave + salinity calculators take entered values, missing stays missing", async () => {
    const w = await call("waveAnalysis", A, { waveHeightMeters: 2, wavePeriodSeconds: 10, windSpeedKnots: 12 });
    assert.equal(w.ok, true, JSON.stringify(w));
    assert.match(JSON.stringify(w.result), /156m/);
    const s = await call("salinityProfile", A, { readings: [
      { depth: 0, salinity: 30, temperature: 18 },
      { depth: 10, salinity: 34, temperature: 12 },
      { depth: 20, salinity: null },
    ] });
    assert.equal(s.ok, true, JSON.stringify(s));
    assert.equal(s.result.readings.length, 2, "reading without salinity is not defaulted to 35");
    assert.equal(s.result.avgSalinity, 32);
  });
});
