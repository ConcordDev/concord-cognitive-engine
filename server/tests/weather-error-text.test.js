// KEY-SWEEP (ENVIRONMENT + CIVIC group, 2026-12-01) — weather-facing
// + HUD error surfacing. (a) held: the NOAA CDO stations form, the
// NWS alerts forms and the OpenWeather 2.5 form are canonical, keys
// threaded from env with honest not-configured messages. (b) was
// partial at these lens-local seams: noaa-climate-stations reported
// "NOAA CDO <status>", the environment feed "nws <status>", and
// HUD's real refusals "HUD <status>" — each discarding the service's
// own error body. (The shared feed layer's bare "HTTP <status>"
// throws are named to the office as a separate platform-seam item.)
// Pristine control: all three legs fail on the pre-fix files.

import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerEnvironmentActions from "../domains/environment.js";
import registerUrbanplanningActions from "../domains/urbanplanning.js";

const ENV = new Map();
const UP = new Map();
function regEnv(domain, name, fn) { ENV.set(name, fn); }
function regUp(domain, name, fn) { UP.set(name, fn); }
function callEnv(name, params = {}) {
  const fn = ENV.get(name);
  assert.ok(fn, `environment.${name} not registered`);
  return fn({ actor: { userId: "sweep" } }, { id: null, data: {}, meta: {} }, params);
}
function callUp(name, params = {}) {
  const fn = UP.get(name);
  assert.ok(fn, `urban-planning.${name} not registered`);
  return fn({}, { id: null, domain: "urban-planning", type: "domain_action", data: params, meta: {} }, params);
}

let realFetch;
before(() => {
  registerEnvironmentActions(regEnv);
  registerUrbanplanningActions(regUp);
  realFetch = globalThis.fetch;
});
beforeEach(() => { globalThis._concordSTATE = {}; });
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.NOAA_CDO_TOKEN;
  delete process.env.HUD_API_TOKEN;
});

describe("weather + HUD service-error surfacing (key-sweep)", () => {
  it("noaa-climate-stations surfaces CDO's own error text", async () => {
    process.env.NOAA_CDO_TOKEN = "test-token-not-real";
    globalThis.fetch = async () => ({
      ok: false, status: 400,
      text: async () => JSON.stringify({ message: "The extent parameter is malformed" }),
      json: async () => ({ message: "The extent parameter is malformed" }),
    });
    const r = await callEnv("noaa-climate-stations", { lat: 40.7, lng: -74 });
    assert.equal(r.ok, false);
    assert.match(String(r.error || ""), /extent parameter is malformed/);
    assert.match(String(r.error || ""), /400/);
  });

  it("the environment feed surfaces the NWS problem detail", async () => {
    globalThis.fetch = async () => ({
      ok: false, status: 503,
      text: async () => JSON.stringify({ title: "Service Unavailable", detail: "NWS API is temporarily unavailable" }),
      json: async () => ({ title: "Service Unavailable", detail: "NWS API is temporarily unavailable" }),
    });
    const r = await callEnv("feed", {});
    assert.equal(r.ok, false);
    assert.match(String(r.error || ""), /NWS API is temporarily unavailable/);
  });

  it("a HUD refusal (non-400/404) surfaces HUD's own error text", async () => {
    process.env.HUD_API_TOKEN = "test-token-not-real";
    globalThis.fetch = async () => ({
      ok: false, status: 500,
      text: async () => JSON.stringify({ error: "HUD backend store unavailable" }),
      json: async () => ({ error: "HUD backend store unavailable" }),
    });
    const r = await callUp("hud-income-limits", { stateAbbr: "NY" });
    assert.equal(r.ok, false);
    assert.match(String(r.error || ""), /HUD backend store unavailable/);
    assert.match(String(r.error || ""), /500/);
  });
});
