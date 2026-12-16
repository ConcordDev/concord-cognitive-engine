import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFitness from "../../domains/fitness.js";

// FIX-fitness-012 (leg 2): the GPX import discarded the track name.
// parseGpx never read the <trk><name> element, gps-record defaulted
// the activity name to "Run (GPX import)" when no explicit name was
// passed, and the frontend passed no name — so an imported activity
// was always labelled "Run (GPX import)". The cure carries the track
// name into the activity label (an explicit name still wins; an
// unnamed GPX keeps the fallback).

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, params) {
  return ACTIONS.get(`fitness.${name}`)(
    { actor: { userId: "user_a" } },
    { id: null, data: {}, meta: {} },
    params,
  );
}
before(() => { registerFitness(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
});

function gpxWithName(nameXml) {
  return `<gpx><trk>${nameXml}<trkseg>
      <trkpt lat="0" lon="0"><time>2026-06-07T00:00:00Z</time></trkpt>
      <trkpt lat="0" lon="0.01"><time>2026-06-07T00:05:00Z</time></trkpt>
    </trkseg></trk></gpx>`;
}

describe("fitness GPX track name (FIX-fitness-012)", () => {
  it("an imported GPX activity carries its track name", () => {
    const r = call("gps-record", { type: "run", gpx: gpxWithName("<name>PR4 GPX Probe Track</name>") });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.name, "PR4 GPX Probe Track");
    assert.equal(r.result.activity.source, "gpx_import");
  });

  it("an unnamed GPX still gets the current fallback label", () => {
    const r = call("gps-record", { type: "run", gpx: gpxWithName("") });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.name, "Run (GPX import)");
  });

  it("an explicit name wins over the GPX track name", () => {
    const r = call("gps-record", { type: "run", name: "Morning Loop", gpx: gpxWithName("<name>PR4 GPX Probe Track</name>") });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.name, "Morning Loop");
  });

  it("a track name with XML entities is decoded", () => {
    const r = call("gps-record", { type: "run", gpx: gpxWithName("<name>Tom &amp; Jerry Run</name>") });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.name, "Tom & Jerry Run");
  });

  it("a whitespace-only track name falls back to the default label", () => {
    const r = call("gps-record", { type: "run", gpx: gpxWithName("<name>   </name>") });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.name, "Run (GPX import)");
  });

  it("a recorded GPS stream (no GPX) still gets the GPS label", () => {
    const r = call("gps-record", {
      type: "run",
      points: [
        { lat: 0, lon: 0, t: "2026-06-07T00:00:00Z" },
        { lat: 0, lon: 0.01, t: "2026-06-07T00:05:00Z" },
      ],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.name, "Run (GPS)");
  });
});
