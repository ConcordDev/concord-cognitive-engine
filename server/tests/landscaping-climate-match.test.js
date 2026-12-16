// Landscaping F4 pin — Climate Match must derive the hardiness
// zone from climate history (average annual extreme minimum),
// not from the coldest day in a 16-day forecast window.
//
// Failure shape (R2 draw-2 filing, 2026-12-03): Poughkeepsie
// 41.7/-73.9 (reference USDA zone 6, coldest ≈ -23 to -18°C)
// printed Zone 9 with coldest -3.2°C and listed Bougainvillea
// and Citrus Tree (z9-11) as suitable.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLandscapingActions from "../domains/landscaping.js";
import { _resetWeatherFeedForTests, setWeatherTransportForTests } from "../lib/weather-feed-sources.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  ACTIONS.set(`${domain}.${name}`, fn);
}
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`landscaping.${name}`);
  if (!fn) throw new Error(`landscaping.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

function stubWeather({ archiveAnnualMin = -20, archiveFails = false } = {}) {
  const time = [];
  const archiveMins = [];
  for (let y = 1996; y <= 2025; y++) {
    time.push(`${y}-01-15`, `${y}-07-15`);
    archiveMins.push(archiveAnnualMin, 18);
  }
  setWeatherTransportForTests(async (url) => {
    if (String(url).includes("archive")) {
      if (archiveFails) throw new Error("archive unreachable");
      return { ok: true, json: async () => ({ daily: { time, temperature_2m_min: archiveMins } }) };
    }
    return {
      ok: true,
      json: async () => ({
        daily: {
          temperature_2m_min: [-3.2, -5, -2],
          temperature_2m_max: [12, 15, 11],
        },
      }),
    };
  });
}

before(() => {
  registerLandscapingActions(register);
});

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  _resetWeatherFeedForTests();
});

describe("landscaping — climate match zone basis", () => {
  it("Poughkeepsie derives zone 6 from history despite a mild forecast", async () => {
    stubWeather();
    const r = await call("climate-match", ctxA, { lat: 41.7, lon: -73.9 });
    assert.equal(r.ok, true);
    assert.equal(r.result.hardinessZone, 6);
    assert.equal(r.result.avgAnnualExtremeMinC, -20);
    assert.equal(r.result.recommendations.some((p) => p.name === "Bougainvillea"), false);
    assert.equal(r.result.recommendations.some((p) => p.name === "Citrus Tree"), false);
  });

  it("archive failure is unavailable, never a forecast-derived zone", async () => {
    stubWeather({ archiveFails: true });
    const r = await call("climate-match", ctxA, { lat: 41.7, lon: -73.9 });
    assert.equal(r.ok, false);
  });
});
