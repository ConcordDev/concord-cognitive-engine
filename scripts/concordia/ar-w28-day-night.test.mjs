
// AR-W28 pin: deterministic sun state from real time inputs (epoch ms,
// latitude, longitude) — same inputs, same state, no clock reads inside.
// Phase/intensity derived from computed solar elevation. This is state
// math only; sky/lighting look is editor proof-blocked (AR-W09 dep).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { sunState, gameClock } from "./day-night.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
// Poughkeepsie-ish coordinates are a TEST fixture input, not a world claim.
const LAT = 41.7, LON = -73.9;
describe("AR-W28 day/night deterministic clock", () => {
  it("midday summer is day, midnight winter is night, deterministic", () => {
    const noon = sunState(Date.UTC(2026, 5, 21, 17, 0), { latitudeDeg: LAT, longitudeDeg: LON });
    assert.equal(noon.phase, "day"); assert.ok(noon.elevationDeg > 40, `${noon.elevationDeg}`);
    assert.ok(noon.intensity > 0.6 && noon.intensity <= 1);
    const mid = sunState(Date.UTC(2026, 11, 21, 5, 0), { latitudeDeg: LAT, longitudeDeg: LON });
    assert.equal(mid.phase, "night"); assert.ok(mid.elevationDeg < -12);
    assert.equal(mid.intensity, 0);
    assert.deepEqual(sunState(Date.UTC(2026, 5, 21, 17, 0), { latitudeDeg: LAT, longitudeDeg: LON }), noon);
  });
  it("elevation rises through morning; azimuth sweeps east to west", () => {
    const at = (h) => sunState(Date.UTC(2026, 5, 21, h, 0), { latitudeDeg: LAT, longitudeDeg: LON });
    assert.ok(at(13).elevationDeg < at(17).elevationDeg);
    assert.ok(at(17).elevationDeg > at(23).elevationDeg);
    assert.ok(at(13).azimuthDeg < at(17).azimuthDeg);
    assert.ok(at(17).azimuthDeg < at(23).azimuthDeg);
    for (const h of [0, 6, 12, 18]) {
      const s = at(h);
      assert.ok(s.azimuthDeg >= 0 && s.azimuthDeg < 360);
      assert.ok(["night", "dawn", "day", "dusk"].includes(s.phase));
    }
  });
  it("invalid inputs are named, never silently defaulted to a sky", () => {
    assert.equal(sunState(NaN, { latitudeDeg: LAT, longitudeDeg: LON }).error, "invalid-time");
    assert.equal(sunState(0, { latitudeDeg: 999, longitudeDeg: 0 }).error, "invalid-latitude");
    assert.equal(sunState(0, {}).error, "invalid-latitude");
  });
  it("game clock scale is explicit config, labelled tuning-pending", () => {
    const g = gameClock(0, { epochMs: 0, dayLengthSec: 3600 });
    assert.equal(g.tuningPending, true);
    assert.equal(gameClock(1800_000, { epochMs: 0, dayLengthSec: 3600 }).dayFraction, 0.5);
    assert.equal(gameClock(3600_000, { epochMs: 0, dayLengthSec: 3600 }).dayFraction, 0);
  });
  it("C# mirror + flag default off", () => {
    assert.match(read(path.join(U, "Scripts/Aura/DayNightClock.cs")), /SunState/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldDayNight, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.world\.dayNight': false/);
  });
});
