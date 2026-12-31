// Ocean Tide Staff standing hardening (lens 20/50): strict/atomic
// no-coercion writes, identical dedupe, import strict whole-refuse
// reconcile buckets, legacy clone-reconcile named byte-preserved,
// delete cleanup unassigns, calendar heal exactly-one
// unverifiable-not-confirmed, generic export masked excludeStateLeg.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerOceanActions from "../domains/ocean.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { clearWeatherCaches } from "../lib/weather-feed-sources.js";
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
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; delete process.env.AISHUB_USERNAME; clearWeatherCaches(); });
afterEach(() => { globalThis.fetch = realFetch; });
const A = { actor: { userId: "hard-a" }, userId: "hard-a" };
const B = { actor: { userId: "hard-b" }, userId: "hard-b" };

describe("ocean staff hardening", () => {
  it("strict/atomic writes: coercion, unknown fields, out-of-range refused whole, no mutation", async () => {
    assert.equal((await call("spot-add", A, { name: "X", kind: "weird" })).ok, false);
    assert.equal((await call("spot-add", A, { name: "X", lat: "42" })).ok, false);
    assert.equal((await call("spot-add", A, { name: "X", lat: 91 })).ok, false);
    assert.equal((await call("spot-add", A, { name: "X", bogus: 1 })).ok, false);
    assert.equal((await call("spot-add", A, { name: 42 })).ok, false);
    const spot = (await call("spot-add", A, { name: "Pier", kind: "surf", lat: 42, lon: -71 })).result.spot;
    assert.equal((await call("spot-update", A, { id: spot.id, name: "New", lat: "bad" })).ok, false);
    assert.equal((await call("staff-board", A)).result.spots[0].name, "Pier", "atomic: name not half-applied");
    assert.equal((await call("session-log", A, { spotId: spot.id, date: "2026-02-30" })).ok, false);
    assert.equal((await call("session-log", A, { spotId: spot.id, rating: 9 })).ok, false);
    assert.equal((await call("session-log", A, { spotId: spot.id, rating: "4" })).ok, false);
    assert.equal((await call("tide-alert-add", A, { stationId: "8443970", tideType: "sideways" })).ok, false);
    assert.equal((await call("tide-alert-add", A, { stationId: "8443970", leadMinutes: 9999 })).ok, false);
    assert.equal((await call("tide-alert-add", A, { stationId: "8443970", leadMinutes: "60" })).ok, false);
    const alert = (await call("tide-alert-add", A, { stationId: "8443970", leadMinutes: 60 })).result.alert;
    assert.equal((await call("staff-alert-toggle", A, { id: alert.id, enabled: "off" })).ok, false);
    assert.equal((await call("staff-tide", A, { stationId: "8443970", units: "furlongs" })).ok, false);
    assert.equal((await call("staff-tide", A, { stationId: "8443970", when: "junk" })).ok, false);
    const b = (await call("staff-board", A)).result;
    assert.equal(b.counts.spots, 1); assert.equal(b.counts.sessions, 0); assert.equal(b.counts.alerts, 1);
    assert.equal(b.alerts[0].enabled, true);
  });

  it("identical dedupe on spot/session/alert adds", async () => {
    const s1 = await call("spot-add", A, { name: "Pier", kind: "surf", lat: 42, lon: -71, notes: "n" });
    const s2 = await call("spot-add", A, { name: "Pier", kind: "surf", lat: 42, lon: -71, notes: "n" });
    assert.equal(s2.result.deduped, true); assert.equal(s2.result.spot.id, s1.result.spot.id);
    const ses = { spotId: s1.result.spot.id, date: "2026-12-23", rating: 4, notes: "x" };
    await call("session-log", A, ses);
    assert.equal((await call("session-log", A, ses)).result.deduped, true);
    const al = { stationId: "8443970", stationName: "Boston", tideType: "high", leadMinutes: 30, label: "l" };
    await call("tide-alert-add", A, al);
    assert.equal((await call("tide-alert-add", A, al)).result.deduped, true);
    const b = (await call("staff-board", A)).result;
    assert.deepEqual([b.counts.spots, b.counts.sessions, b.counts.alerts], [1, 1, 1]);
  });

  it("delete cleanup unassigns sessions, never deletes the log", async () => {
    const spot = (await call("spot-add", A, { name: "Pier" })).result.spot;
    await call("session-log", A, { spotId: spot.id, date: "2026-12-23", rating: 4 });
    const del = await call("spot-delete", A, { id: spot.id });
    assert.equal(del.result.sessionsUnassigned, 1);
    const b = (await call("staff-board", A)).result;
    assert.equal(b.counts.spots, 0); assert.equal(b.counts.sessions, 1);
    assert.equal(b.sessions[0].spotId, null); assert.equal(b.sessions[0].spotName, "Pier");
  });

  it("import strict whole-refuse, buckets, changed lands + relinks, identical dedupes", async () => {
    const spot = (await call("spot-add", A, { name: "Pier", lat: 42, lon: -71 })).result.spot;
    await call("session-log", A, { spotId: spot.id, date: "2026-12-23", rating: 4 });
    await call("tide-alert-add", A, { stationId: "8443970", leadMinutes: 30 });
    const ex = JSON.parse((await call("staff-export", A)).result.content);
    const bad = structuredClone(ex); bad.spots[0].lat = "42";
    assert.equal((await call("staff-import", B, { content: JSON.stringify(bad) })).ok, false);
    assert.equal((await call("staff-board", B)).result.counts.spots, 0, "whole refuse, no mutation");
    const ghost = structuredClone(ex); ghost.sessions[0].spotId = "spot_ghost";
    assert.equal((await call("staff-import", B, { content: JSON.stringify(ghost) })).ok, false);
    const dup = structuredClone(ex); dup.spots.push(structuredClone(dup.spots[0]));
    assert.equal((await call("staff-import", B, { content: JSON.stringify(dup) })).ok, false);
    const imp = await call("staff-import", B, { content: JSON.stringify(ex) });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.equal(imp.result.buckets.spots.imported, 1);
    assert.equal(imp.result.buckets.sessions.imported, 1);
    assert.equal(imp.result.buckets.alerts.imported, 1);
    const again = await call("staff-import", B, { content: JSON.stringify(ex) });
    assert.equal(again.result.deduped, true);
    assert.equal(again.result.buckets.spots.deduped, 1);
    const changed = structuredClone(ex); changed.spots[0].name = "Pier Renamed"; changed.spots[0].notes = "changed";
    const imp2 = await call("staff-import", B, { content: JSON.stringify(changed) });
    assert.equal(imp2.result.buckets.spots.imported, 1, "changed same-id spot lands");
    const b = (await call("staff-board", B)).result;
    assert.equal(b.counts.spots, 2); assert.equal(b.counts.sessions, 1, "session deduped/relinked, not duplicated");
    const renamed = b.spots.find((s) => s.name === "Pier Renamed");
    assert.equal(b.sessions[0].spotId, renamed.id, "session relinked to changed spot");
  });

  it("legacy clone-reconcile named, stored byte-preserved, own export reimports", async () => {
    globalThis._concordSTATE = { oceanLens: {
      spots: new Map([["hard-a", [null, "junk", { id: "spot_old", name: "Old Pier", kind: "weird", lat: 999, lon: -71, stationId: 42, notes: "keep", extra: 1 }]]]),
      sessions: new Map([["hard-a", [{ id: "ses_old", spotId: "spot_ghost", spotName: "Ghost", date: "2026-12-01", rating: 99, notes: "keep" }]]]),
      alerts: new Map([["hard-a", [{ id: "alrt_old", stationId: "8443970", stationName: "Boston", tideType: "sideways", leadMinutes: 9999, enabled: "yes" }]]]),
    } };
    const before = JSON.stringify([...globalThis._concordSTATE.oceanLens.spots.get("hard-a")]);
    const b = (await call("staff-board", A)).result;
    assert.equal(b.counts.spots, 1); assert.equal(b.counts.sessions, 1); assert.equal(b.counts.alerts, 1);
    assert.ok(Array.isArray(b.legacyReconciled) && b.legacyReconciled.length > 0, JSON.stringify(b));
    assert.equal(b.sessions[0].spotId, null, "ghost spot unassigned");
    assert.equal(JSON.stringify([...globalThis._concordSTATE.oceanLens.spots.get("hard-a")]), before, "stored byte-preserved");
    const ex = await call("staff-export", A);
    const imp = await call("staff-import", B, { content: ex.result.content });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.equal(imp.result.board.counts.spots, 1);
  });

  it("calendar heal exactly-one, unverifiable not confirmed", async () => {
    let created = 0; let alive = true;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: `ev${created}` } } }; }],
      ["calendar.events-search", async () => alive
        ? { ok: true, result: { events: [{ id: "ev1", title: "High tide", description: "x" }], total: 1 } }
        : { ok: true, result: { events: [], total: 0 } }],
    ]);
    const args = { title: "High tide", start: "2026-12-24T11:18:00.000Z", end: "2026-12-24T11:48:00.000Z" };
    assert.equal((await call("staff-calendar", A, args)).result.confirmed, true);
    const dup = await call("staff-calendar", A, args);
    assert.equal(dup.result.deduped, true); assert.equal(created, 1);
    alive = false;
    const healed = await call("staff-calendar", A, args);
    assert.equal(healed.result.confirmed, true); assert.equal(created, 2, "deleted event healed exactly-one");
    // Unverifiable: search fails -> not confirmed, no duplicate.
    globalThis.__concordLensActions.set("calendar.events-search", async () => ({ ok: false, error: "down" }));
    const unv = await call("staff-calendar", A, args);
    assert.equal(unv.result.confirmed, false); assert.equal(created, 2);
    assert.match(unv.result.note, /could not verify|not confirmed/i);
    assert.equal((await call("staff-calendar", A, { title: "X", start: args.start, end: args.start })).ok, false);
  });

  it("generic export counts only, masked, excludeStateLeg", async () => {
    const spot = (await call("spot-add", A, { name: "Secret Pier", lat: 42.36, lon: -71.05, stationId: "8443970", notes: "secret notes" })).result.spot;
    await call("session-log", A, { spotId: spot.id, date: "2026-12-23", notes: "secret session" });
    const { collectLensExport } = await import("../lib/lens-export.js");
    const out = await collectLensExport({ domain: "ocean", ctx: A, runMacro: async () => ({ ok: true, artifacts: [] }) });
    const text = JSON.stringify(out);
    assert.doesNotMatch(text, /Secret Pier|secret notes|secret session|42\.36|8443970/);
    assert.match(text, /"spots":1/);
  });

  // AUDIT-20 P2-1/P2-2: missing surf data is honest no-score, and
  // empty/non-numeric coordinates refuse instead of becoming 0,0.
  it("surf missing data: no score fabricated; empty coords refuse, no fetch", async () => {
    let fetches = 0;
    const nulls = Array(24).fill(null);
    globalThis.fetch = async (url) => {
      fetches++;
      if (String(url).includes("marine-api")) {return { ok: true, json: async () => ({ hourly: {
        wave_height: nulls, wave_period: nulls, swell_wave_height: nulls,
        swell_wave_period: nulls, wind_wave_height: nulls } }) };}
      return { ok: true, json: async () => ({ hourly: { wind_speed_10m: nulls } }) };
    };
    const noData = await call("surf-score", A, { lat: 10.1, lon: 20.2 });
    assert.equal(noData.result.score, null, JSON.stringify(noData));
    assert.equal(noData.result.rating, null);
    assert.equal(noData.result.status, "NOT_COMPUTED");
    assert.ok(noData.result.missingInputs.length >= 1);
    assert.equal(noData.result.components.swellHeightM, null, "components never zero-filled");
    assert.doesNotMatch(JSON.stringify(noData.result), /poor|30\/100|0\.0m swell/);
    // Partial data (swell present, wind missing) also earns no score.
    globalThis.fetch = async (url) => {
      fetches++;
      if (String(url).includes("marine-api")) {return { ok: true, json: async () => ({ hourly: {
        wave_height: Array(24).fill(2), wave_period: Array(24).fill(12),
        swell_wave_height: Array(24).fill(2.2), swell_wave_period: Array(24).fill(13),
        wind_wave_height: Array(24).fill(0.3) } }) };}
      return { ok: true, json: async () => ({ hourly: { wind_speed_10m: nulls } }) };
    };
    const partial = await call("surf-score", A, { lat: 11.1, lon: 21.2 });
    assert.equal(partial.result.score, null, JSON.stringify(partial));
    assert.match(JSON.stringify(partial.result.missingInputs), /wind/i);
    // Empty / junk coordinates refuse whole and never fetch 0,0.
    fetches = 0;
    globalThis.fetch = async () => { fetches++; return { ok: true, json: async () => ({ hourly: {}, current: { wave_height: 2, wave_period: 10 } }) }; };
    for (const bad of [{ lat: "", lon: "" }, { lat: "  ", lon: -71 }, { lat: "abc", lon: -71 },
      { lat: null, lon: -71 }, { lat: true, lon: -71 }, { lat: 42, lon: [] }]) {
      assert.equal((await call("marine-forecast", A, bad)).ok, false, JSON.stringify(bad));
      assert.equal((await call("surf-score", A, bad)).ok, false, JSON.stringify(bad));
      assert.equal((await call("sea-surface-temp", A, bad)).ok, false, JSON.stringify(bad));
    }
    assert.equal((await call("ais-vessels", A, { latMin: "", latMax: 35, lonMin: -130, lonMax: -120 })).ok, false);
    assert.equal((await call("sea-surface-temp", A, { points: [{ lat: "", lon: "" }] })).ok, false,
      "SST layer points with empty coords refuse, not skip-or-zero");
    const wave = await call("waveAnalysis", A, { lat: "", lon: "" });
    assert.equal(wave.result.status, "NOT_COMPUTED", "empty coords do not fetch Gulf of Guinea waves");
    assert.equal(fetches, 0, "no upstream fetch for refused coordinates");
    // Explicit 0,0 remains a real, caller-chosen coordinate.
    globalThis.fetch = async (url) => String(url).includes("marine-api")
      ? { ok: true, json: async () => ({ hourly: { time: ["2026-12-24T00:00"], wave_height: [1] } }) }
      : { ok: true, json: async () => ({ hourly: {} }) };
    assert.equal((await call("marine-forecast", A, { lat: 0, lon: 0, hours: 1 })).ok, true);
  });

  // AUDIT-20 P2-3 + minors: import spotName is server-derived from the
  // landed spot, object payloads obey the 2MB cap, CSV cells cannot
  // smuggle spreadsheet formulas.
  it("import spotName server-derived; object cap; CSV formula escaped", async () => {
    const spot = (await call("spot-add", A, { name: "RealName", kind: "surf", lat: 42.36, lon: -71.05 })).result.spot;
    const payload = { kind: "concord-tidestaff-export", version: 1, spots: [], alerts: [],
      sessions: [{ id: "ses_fake1", spotId: spot.id, spotName: "FAKE NAME", date: "2026-12-23", rating: 4,
        conditions: "+2+2", notes: "=HYPERLINK(\"https://evil.example\",\"x\")" }] };
    const imp = await call("staff-import", A, { content: JSON.stringify(payload) });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    const b = (await call("staff-board", A)).result;
    assert.equal(b.sessions[0].spotId, spot.id);
    assert.equal(b.sessions[0].spotName, "RealName", "landed spot name wins over payload label");
    const csv = (await call("session-export", A, { format: "csv" })).result.content;
    assert.match(csv, /RealName/); assert.doesNotMatch(csv, /FAKE NAME/);
    assert.doesNotMatch(csv, /"=HYPERLINK/); assert.match(csv, /"'=HYPERLINK/);
    assert.doesNotMatch(csv, /"\+2\+2"/); assert.match(csv, /"'\+2\+2"/);
    assert.match(csv, /"-71\.05"/, "negative numeric cells stay numeric, not apostrophe-prefixed");
    const big = { kind: "concord-tidestaff-export", version: 1, provenance: "x".repeat(3 * 1024 * 1024),
      spots: [], sessions: [], alerts: [] };
    assert.equal((await call("staff-import", B, { content: big })).ok, false, "object payload over 2MB cap refused");
    assert.equal((await call("staff-board", B)).result.counts.spots, 0);
  });

  // AUDIT-20 P2-4: Beaufort runs to 12; salinity readings outside a
  // plausible ocean band are dropped and named, never verdicts.
  it("beaufort to 12, negative wind null; salinity bounds drop-and-name", async () => {
    const table = [[0, 0], [3, 1], [6, 2], [10, 3], [16, 4], [21, 5], [27, 6],
      [33, 7], [40, 8], [47, 9], [55, 10], [63, 11], [64, 12], [70, 12]];
    for (const [kt, bf] of table) {
      const r = await call("waveAnalysis", A, { waveHeightMeters: 2, wavePeriodSeconds: 10, windSpeedKnots: kt });
      assert.equal(r.result.beaufortScale, bf, `${kt} kt`);
    }
    const neg = await call("waveAnalysis", A, { waveHeightMeters: 2, wavePeriodSeconds: 10, windSpeedKnots: -5 });
    assert.equal(neg.result.beaufortScale, null, "negative wind is not Beaufort calm");
    const s = await call("salinityProfile", A, { readings: [
      { depth: -5, salinity: 35 }, { depth: 0, salinity: 999 }, { depth: 10, salinity: -3 },
      { depth: 20000, salinity: 35 }, { depth: 20, salinity: 34 }, { depth: 30, salinity: 36 }] });
    assert.equal(s.result.readings.length, 2, JSON.stringify(s.result));
    assert.equal(s.result.avgSalinity, 35);
    assert.equal(s.result.droppedReadings.length, 4);
    assert.match(s.result.droppedReadings.join(" "), /depth/i);
    assert.match(s.result.droppedReadings.join(" "), /salinity/i);
    const allBad = await call("salinityProfile", A, { readings: [{ depth: -5, salinity: 999 }] });
    assert.equal(allBad.result.readings.length, 0);
    assert.ok(allBad.result.avgSalinity == null && allBad.result.waterMass == null,
      "no verdict from dropped readings");
    assert.match(allBad.result.message, /dropped|out of range|plausible/i);
    const estuary = await call("salinityProfile", A, { readings: [{ depth: 0, salinity: 0 }] });
    assert.equal(estuary.result.readings.length, 1, "fresh surface reading is plausible");
  });

  // AUDIT-20 P2-5: calendar dedupe identity is the exact window
  // (title + start + end + description), not title+start alone.
  it("calendar dedupe exact end/description; legacy receipt not confirmed", async () => {
    let events = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => {
        const ev = { id: `ev${events.length + 1}`, title: p.title, start: p.start, end: p.end, description: p.description };
        events.push(ev); return { ok: true, result: { event: ev } };
      }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [...events], total: events.length } })],
    ]);
    const base = { title: "High tide", start: "2026-12-24T11:18:00.000Z", end: "2026-12-24T11:48:00.000Z" };
    assert.equal((await call("staff-calendar", A, base)).result.confirmed, true);
    assert.equal((await call("staff-calendar", A, base)).result.deduped, true);
    assert.equal(events.length, 1);
    const longer = await call("staff-calendar", A, { ...base, end: "2026-12-24T12:18:00.000Z" });
    assert.equal(longer.result.confirmed, true, JSON.stringify(longer));
    assert.notEqual(longer.result.deduped, true, "different end is not the deduped window");
    assert.equal(events.length, 2); assert.equal(events[1].end, "2026-12-24T12:18:00.000Z");
    assert.equal((await call("staff-calendar", A, { ...base, end: "2026-12-24T12:18:00.000Z" })).result.deduped, true);
    const otherDesc = await call("staff-calendar", A, { ...base, description: "Bring the long board" });
    assert.equal(otherDesc.result.confirmed, true);
    assert.equal(events.length, 3, "different description is a different slot identity");
    // A pre-fix receipt (title+start key, no end stored) whose Calendar
    // event ends at a different time cannot confirm this exact window:
    // not confirmed, no duplicate created.
    events = [{ id: "ev-old", title: "High tide", start: base.start,
      end: "2026-12-24T12:48:00.000Z", description: "x" }];
    globalThis._concordSTATE = { oceanLens: { staffReceipts: new Map([
      [`calendar:hard-a:high tide:${base.start}`, { eventId: "ev-old", marker: "ocean-tidestaff:x", at: "2026-12-24T00:00:00.000Z" }],
    ]) } };
    const legacy = await call("staff-calendar", A, base);
    assert.equal(legacy.result.confirmed, false, JSON.stringify(legacy));
    assert.equal(events.length, 1, "legacy receipt creates no duplicate");
  });
});
