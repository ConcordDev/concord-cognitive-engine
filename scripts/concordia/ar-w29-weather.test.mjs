
// AR-W29 pin: weather state machine + season derivation + deterministic
// seeded selection; live feed absent = honest not-configured, never
// invented live weather. Weights are tuning-pending proposals.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { seasonFor, canTransition, transition, seededWeather, resolveWeather, STATES }
  from "./weather.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("AR-W29 weather", () => {
  it("season from real date + hemisphere", () => {
    assert.equal(seasonFor(Date.UTC(2026, 0, 15), "north"), "winter");
    assert.equal(seasonFor(Date.UTC(2026, 6, 15), "north"), "summer");
    assert.equal(seasonFor(Date.UTC(2026, 0, 15), "south"), "summer");
    assert.equal(seasonFor(NaN, "north"), null);
  });
  it("state machine: legal edges only, illegal named not forced", () => {
    assert.ok(canTransition("clear", "overcast"));
    assert.ok(!canTransition("clear", "storm"));
    assert.deepEqual(transition("clear", "storm"),
      { ok: false, from: "clear", to: "storm", reason: "illegal-transition" });
    assert.equal(transition("overcast", "rain").ok, true);
    assert.equal(transition("bogus", "rain").reason, "unknown-state");
    for (const s of STATES) assert.ok(canTransition(s, s));
  });
  it("seeded selection deterministic, season-gated snow", () => {
    const a = seededWeather({ seed: "hub", slot: 42, season: "summer" });
    assert.deepEqual(a, seededWeather({ seed: "hub", slot: 42, season: "summer" }));
    assert.equal(a.source, "seeded-simulation");
    assert.equal(a.tuningPending, true);
    for (let slot = 0; slot < 200; slot++)
      assert.notEqual(seededWeather({ seed: "hub", slot, season: "summer" }).state, "snow");
    let sawSnow = false;
    for (let slot = 0; slot < 200 && !sawSnow; slot++)
      sawSnow = seededWeather({ seed: "hub", slot, season: "winter" }).state === "snow";
    assert.ok(sawSnow, "winter can snow");
  });
  it("no feed configured: honest not-configured, no live claim", () => {
    const r = resolveWeather({ seed: "hub", slot: 1, season: "spring", feed: null });
    assert.equal(r.liveFeed, "not-configured");
    assert.equal(r.source, "seeded-simulation");
    const fed = resolveWeather({ seed: "hub", slot: 1, season: "spring",
      feed: { state: "rain", observedAtMs: 123 } });
    assert.equal(fed.source, "live-feed"); assert.equal(fed.state, "rain");
    const bad = resolveWeather({ seed: "hub", slot: 1, season: "spring",
      feed: { state: "lava" } });
    assert.equal(bad.liveFeed, "invalid-feed-state");
    assert.equal(bad.source, "seeded-simulation");
  });
  it("C# mirror + flag default off", () => {
    assert.match(read(path.join(U, "Scripts/Aura/WeatherState.cs")), /CanTransition/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldWeather, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.world\.weather': false/);
  });
});
