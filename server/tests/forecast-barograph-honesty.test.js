/**
 * Forecast — The Barograph honesty pins.
 * Run: node --test server/tests/forecast-barograph-honesty.test.js
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  baroPlaceSave, baroPlaceList, baroPlaceDelete,
  baroSnapshotSave, baroObservationAdd, baroBoard,
  baroDecision, baroExport, baroCalendar,
} from "../lib/world-forecast.js";

const A = "baro-a", B = "baro-b";
function bootDb() { return new Database(":memory:"); }

describe("Barograph places", () => {
  it("validates coordinates, duplicate names refused, isolation, delete own only", () => {
    const db = bootDb();
    assert.equal(baroPlaceSave(db, A, { name: "Home field", lat: 91, lon: 0 }).ok, false);
    assert.equal(baroPlaceSave(db, A, { name: " ", lat: 41.7, lon: -73.93 }).ok, false);
    const saved = baroPlaceSave(db, A, { name: "Home field", lat: 41.7, lon: -73.93 });
    assert.equal(saved.ok, true);
    assert.equal(baroPlaceSave(db, A, { name: "home field", lat: 41.7, lon: -73.93 }).ok, false);
    assert.equal(baroPlaceList(db, A).places.length, 1);
    assert.equal(baroPlaceList(db, B).places.length, 0);
    assert.equal(baroPlaceDelete(db, B, saved.place.id).ok, false);
    assert.equal(baroPlaceDelete(db, A, saved.place.id).ok, true);
    assert.equal(baroPlaceList(db, A).places.length, 0);
    db.close();
  });
});

describe("Barograph snapshots and observations", () => {
  it("snapshot requires source fetch time and bounded rain; observation compares with basis, no invented accuracy", () => {
    const db = bootDb();
    assert.equal(baroSnapshotSave(db, A, { placeName: "Home field", lat: 41.7, lon: -73.93, currentTempC: 12, maxRainPct24h: 140, fetchedAt: 1700000000000 }).ok, false);
    assert.equal(baroSnapshotSave(db, A, { placeName: "Home field", lat: 41.7, lon: -73.93, currentTempC: 12, maxRainPct24h: 70 }).ok, false);
    const snap = baroSnapshotSave(db, A, { placeName: "Home field", lat: 41.7, lon: -73.93, currentTempC: 12.5, maxRainPct24h: 70, fetchedAt: 1700000000000, source: "Open-Meteo" });
    assert.equal(snap.ok, true);
    assert.match(snap.note, /Open-Meteo/);
    assert.equal(baroObservationAdd(db, A, { placeName: "Home field", observedAt: 1700003600000, tempC: 99, rained: true }).ok, false);
    const obs = baroObservationAdd(db, A, { placeName: "Home field", observedAt: 1700003600000, tempC: 10.5, rained: true, note: "TEST observation" });
    assert.equal(obs.ok, true);
    assert.equal(obs.comparison.tempAbsErrorC, 2);
    assert.equal(obs.comparison.snapshotMaxRainPct24h, 70);
    assert.match(obs.comparison.basis, /single saved snapshot/i);
    const board = baroBoard(db, A);
    assert.equal(board.snapshots.length, 1);
    assert.equal(board.observations.length, 1);
    assert.equal(board.comparisonSummary.paired, 1);
    assert.equal(board.comparisonSummary.meanTempAbsErrorC, 2);
    assert.match(board.comparisonSummary.basis, /not an accuracy score/i);
    assert.equal(baroBoard(db, B).snapshots.length, 0);
    db.close();
  });

  it("observation without a prior snapshot compares to nothing, named", () => {
    const db = bootDb();
    const obs = baroObservationAdd(db, A, { placeName: "Nowhere field", observedAt: 1700003600000, tempC: 8, rained: false });
    assert.equal(obs.ok, true);
    assert.equal(obs.comparison, null);
    assert.match(obs.note, /no saved snapshot/i);
    db.close();
  });
});

describe("Barograph decision cards from one series", () => {
  const breakdown = Array.from({ length: 24 }, (_, h) => ({
    hour_offset: h, clock_hour: (10 + h) % 24,
    temperature_c: 10 + h * 0.2, humidity_pct: h < 6 ? 85 : 45,
    confidence: Math.max(0.3, 0.8 - h * 0.02),
  }));
  it("umbrella from kind+confidence, dry window from humidity series, confidence words decay", () => {
    const d = baroDecision({ weather: { kind: "rain", confidence: 0.72, temperature_c: 12 } }, breakdown);
    assert.equal(d.umbrella.answer, "Yes");
    assert.match(d.umbrella.basis, /rain/);
    assert.match(d.umbrella.basis, /72%/);
    assert.ok(d.dryWindow.startOffset >= 6);
    assert.match(d.dryWindow.basis, /humidity/i);
    assert.match(d.confidence.words, /less certain later/i);
    assert.ok(d.confidence.later < d.confidence.now);
  });
  it("clear kind does not invent rain; missing series says so", () => {
    const d = baroDecision({ weather: { kind: "clear", confidence: 0.6, temperature_c: 15 } }, breakdown);
    assert.equal(d.umbrella.answer, "No");
    const empty = baroDecision(null, []);
    assert.equal(empty.umbrella.answer, "Unknown");
    assert.equal(empty.dryWindow, null);
  });
});

describe("Barograph export and calendar", () => {
  it("export provenance, own records only; calendar deduped, absent dispatch record-only", async () => {
    const db = bootDb();
    baroPlaceSave(db, A, { name: "Home field", lat: 41.7, lon: -73.93 });
    baroPlaceSave(db, B, { name: "Other field", lat: 40, lon: -74 });
    const exported = baroExport(db, A);
    assert.equal(exported.ok, true);
    assert.match(exported.content, /Provenance:/);
    assert.ok(exported.content.includes("Home field"));
    assert.ok(!exported.content.includes("Other field"));

    const calls = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (ctx, _a, params) => { calls.push(params); return { ok: true, result: { event: { id: "evt_baro_1" } } }; }],
    ]);
    const cal = await baroCalendar(db, A, { date: "2027-01-15", title: "Rain alert check" });
    assert.equal(cal.confirmed, true);
    const again = await baroCalendar(db, A, { date: "2027-01-15", title: "Rain alert check" });
    // No events-search dispatch here: the receipt cannot be verified
    // alive, so it must NOT report confirmed/deduped (audit 7-10 P2).
    assert.equal(again.confirmed, false);
    assert.equal(again.deduped, false);
    assert.match(again.note, /could not verify/i);
    assert.equal(calls.length, 1);
    assert.equal((await baroCalendar(db, A, { date: "2027-02-30", title: "Bad" })).ok, false);
    globalThis.__concordLensActions = new Map();
    const absent = await baroCalendar(db, A, { date: "2027-01-16", title: "Rain alert check" });
    assert.equal(absent.confirmed, false);
    assert.match(absent.note, /record-only/i);
    db.close();
  });
});

describe("Barograph standing checks (checkpoint10)", () => {
  it("strict strings/numbers: non-string, over-long, bool/empty coords refused, nothing stored", async () => {
    const { forecastExportRows } = await import("../lib/world-forecast.js");
    const db = bootDb();
    assert.equal(baroPlaceSave(db, A, { name: { x: 1 }, lat: 41, lon: -73 }).ok, false);
    assert.equal(baroPlaceSave(db, A, { name: "x".repeat(81), lat: 41, lon: -73 }).ok, false);
    assert.equal(baroPlaceSave(db, A, { name: "Bool field", lat: true, lon: "" }).ok, false);
    assert.equal(baroPlaceSave(db, A, { name: "Null field", lat: null, lon: null }).ok, false);
    assert.equal(baroSnapshotSave(db, A, { placeName: ["x"], lat: 41, lon: -73, fetchedAt: 1700000000000 }).ok, false);
    assert.equal(baroObservationAdd(db, A, { placeName: "F", observedAt: 1700003600000, tempC: true }).ok, false);
    assert.equal(baroBoard(db, A).places.length, 0);
    assert.equal(baroBoard(db, A).snapshots.length, 0);
    assert.equal(baroBoard(db, A).observations.length, 0);
    db.close();
  });
  it("identical snapshot/observation deduped; generic export rows carry baro buckets once", async () => {
    const { forecastExportRows } = await import("../lib/world-forecast.js");
    const db = bootDb();
    baroPlaceSave(db, A, { name: "Home field", lat: 41.7, lon: -73.93 });
    const s1 = baroSnapshotSave(db, A, { placeName: "Home field", lat: 41.7, lon: -73.93, currentTempC: 12.5, maxRainPct24h: 70, fetchedAt: 1700000000000, source: "Open-Meteo" });
    const s2 = baroSnapshotSave(db, A, { placeName: "Home field", lat: 41.7, lon: -73.93, currentTempC: 12.5, maxRainPct24h: 70, fetchedAt: 1700000000000, source: "Open-Meteo" });
    assert.equal(s2.deduped, true); assert.equal(s2.snapshot.id, s1.snapshot.id);
    const o1 = baroObservationAdd(db, A, { placeName: "Home field", observedAt: 1700003600000, tempC: 10.5, rained: true, note: "TEST" });
    const o2 = baroObservationAdd(db, A, { placeName: "Home field", observedAt: 1700003600000, tempC: 10.5, rained: true, note: "TEST" });
    assert.equal(o2.deduped, true); assert.equal(o2.observation.id, o1.observation.id);
    assert.equal(baroBoard(db, A).snapshots.length, 1);
    assert.equal(baroBoard(db, A).observations.length, 1);
    const rows = forecastExportRows(db, A);
    for (const t of ["forecast-baro-place", "forecast-baro-snapshot", "forecast-baro-observation"])
      {assert.equal(rows.filter(r => r.type === t).length, 1, t);}
    assert.equal(forecastExportRows(db, B).filter(r => r.type.startsWith("forecast-baro")).length, 0);
    db.close();
  });
  it("calendar stale receipt heals exactly one; alive receipt dedupes", async () => {
    const db = bootDb();
    let events = []; let seq = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { const e = { id: `ev${++seq}`, ...p }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, p) => { const hits = events.filter(e => (e.title + e.description).includes(p.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    try {
      const r1 = await baroCalendar(db, A, { date: "2027-01-15", title: "Rain check" });
      assert.equal(r1.confirmed, true); assert.equal(events.length, 1);
      const r2 = await baroCalendar(db, A, { date: "2027-01-15", title: "Rain check" });
      assert.equal(r2.deduped, true); assert.equal(events.length, 1);
      events = []; // user deleted it in Calendar
      const r3 = await baroCalendar(db, A, { date: "2027-01-15", title: "Rain check" });
      assert.equal(r3.confirmed, true); assert.equal(r3.deduped, false); assert.equal(events.length, 1);
      assert.equal((await baroCalendar(db, A, { date: "2027-01-15", title: { x: 1 } })).ok, false);
      assert.equal((await baroCalendar(db, A, { date: "2027-02-30", title: "X" })).ok, false);
    } finally { delete globalThis.__concordLensActions; db.close(); }
  });
});

describe("Barograph audit 7-10 pass2", () => {
  it("no baseline: multi-day/hourly invent no kind or confidence; decision words carry no %", async () => {
    const { composeMultiDay, composeHourly } = await import("../lib/world-forecast.js");
    const db = bootDb();
    const md = await composeMultiDay(db, null, "empty-world", 3);
    assert.equal(md.ok, true);
    for (const d of md.outlook) { assert.equal(d.weather.kind, null); assert.equal(d.weather.confidence, null); }
    const hr = await composeHourly(db, null, "empty-world", 24);
    for (const h of hr.breakdown) assert.equal(h.confidence, null);
    const dec = baroDecision(md.base, hr.breakdown);
    assert.equal(dec.umbrella.answer, "Unknown");
    assert.equal(dec.confidence.now, null);
    assert.doesNotMatch(dec.confidence.words, /\d+%/);
    db.close();
  });
  it("snapshot provenance strict: future fetch, hex/string lat, unknown source refused; saved source labelled not server-verified", () => {
    const db = bootDb(); const now = Date.now();
    const base = { placeName: "F", lat: 41.7, lon: -73.93, currentTempC: 12, maxRainPct24h: 70, source: "Open-Meteo" };
    assert.equal(baroSnapshotSave(db, A, { ...base, fetchedAt: now + 86400000 * 365 }).ok, false);
    assert.equal(baroSnapshotSave(db, A, { ...base, lat: "0x29", fetchedAt: now - 1000 }).ok, false);
    assert.equal(baroSnapshotSave(db, A, { ...base, lat: "41.7", fetchedAt: now - 1000 }).ok, false);
    assert.equal(baroSnapshotSave(db, A, { ...base, source: "Totally Real Weather Inc", fetchedAt: now - 1000 }).ok, false);
    assert.equal(baroSnapshotSave(db, A, { ...base, fetchedAt: String(now - 1000) }).ok, false);
    assert.equal(baroBoard(db, A).snapshots.length, 0);
    const snap = baroSnapshotSave(db, A, { ...base, fetchedAt: now - 1000 });
    assert.equal(snap.ok, true);
    assert.match(snap.note, /not server-verified|as reported/i);
    assert.match(baroBoard(db, A).note, /not server-verified|as reported/i);
    db.close();
  });
  it("observation strict: future time, non-boolean rained, string numbers refused, nothing stored", () => {
    const db = bootDb(); const now = Date.now();
    assert.equal(baroObservationAdd(db, A, { placeName: "F", observedAt: now + 86400000, tempC: 10, rained: true }).ok, false);
    assert.equal(baroObservationAdd(db, A, { placeName: "F", observedAt: now - 1000, tempC: 10, rained: "yes" }).ok, false);
    assert.equal(baroObservationAdd(db, A, { placeName: "F", observedAt: String(now - 1000), tempC: 10 }).ok, false);
    assert.equal(baroObservationAdd(db, A, { placeName: "F", observedAt: now - 1000, tempC: "0xa" }).ok, false);
    assert.equal(baroBoard(db, A).observations.length, 0);
    db.close();
  });
  it("place delete refuses coerced ids", () => {
    const db = bootDb();
    const saved = baroPlaceSave(db, A, { name: "Home field", lat: 41.7, lon: -73.93 });
    assert.equal(baroPlaceDelete(db, A, { toString: () => saved.place.id }).ok, false);
    assert.equal(baroPlaceDelete(db, A, 123).ok, false);
    assert.equal(baroPlaceList(db, A).places.length, 1);
    assert.equal(baroPlaceDelete(db, A, saved.place.id).ok, true);
    db.close();
  });
  it("calendar receipt unverifiable (search absent/inconclusive) is not confirmed; no duplicate made", async () => {
    const db = bootDb(); let creates = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { creates++; return { ok: true, result: { event: { id: "ev1" } } }; }],
    ]);
    try {
      assert.equal((await baroCalendar(db, A, { date: "2027-01-15", title: "Rain check" })).confirmed, true);
      const unverified = await baroCalendar(db, A, { date: "2027-01-15", title: "Rain check" });
      assert.equal(unverified.confirmed, false); assert.equal(unverified.deduped, false);
      assert.match(unverified.note, /could not verify/i); assert.equal(creates, 1);
      globalThis.__concordLensActions.set("calendar.events-search", async () => ({ ok: true, result: { events: [], total: 500 } }));
      const inconclusive = await baroCalendar(db, A, { date: "2027-01-15", title: "Rain check" });
      assert.equal(inconclusive.confirmed, false); assert.equal(creates, 1);
    } finally { delete globalThis.__concordLensActions; db.close(); }
  });
  it("generic export cap: baro rows survive cap and omission is named, never silent", async () => {
    const { forecastExportRows, persistForecast } = await import("../lib/world-forecast.js");
    const db = bootDb();
    baroPlaceSave(db, A, { name: "Home field", lat: 41.7, lon: -73.93 });
    baroSnapshotSave(db, A, { placeName: "Home field", lat: 41.7, lon: -73.93, fetchedAt: Date.now() - 1000, source: "Open-Meteo" });
    baroObservationAdd(db, A, { placeName: "Home field", observedAt: Date.now() - 500, tempC: 10, rained: true });
    for (let i = 0; i < 5; i++) persistForecast(db, `w${i}`, { window_hours: 24, weather: { kind: "clear", confidence: 0.6 } }, A);
    const rows = forecastExportRows(db, A, 4);
    assert.ok(rows.length <= 4);
    for (const t of ["forecast-baro-place", "forecast-baro-snapshot", "forecast-baro-observation"])
      {assert.equal(rows.filter(r => r.type === t).length, 1, t);}
    const trunc = rows.find(r => r.type === "forecast-export-truncated");
    assert.ok(trunc, "truncation row present");
    assert.ok(trunc.data.omitted >= 5);
    db.close();
  });
});
