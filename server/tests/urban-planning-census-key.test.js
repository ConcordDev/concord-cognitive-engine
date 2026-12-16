// FIX-urban-planning-001 (honest-message build) — when CENSUS_API_KEY
// is unset, census-acs-county speaks "Census API key not configured"
// instead of surfacing the upstream refusal as "census unreachable:
// census 400", which misdescribes a configuration gap as a network
// failure (Census refuses keyless requests outright — api.census.gov
// redirects them to its Missing Key page; proven live 2026-12-01).
// The HUD leg already speaks its not-configured form; leg 3 pins it.
// Pristine control: leg 1 fails on the uncured module (it attempts the
// fetch and, under the no-egress preload, reports "census unreachable:
// ..."); legs 2–3 pass both ways.

import { describe, it, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerUrbanplanningActions from "../domains/urbanplanning.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) {
  assert.equal(domain, "urban-planning", `unexpected domain: ${domain}`);
  ACTIONS.set(name, fn);
}

function call(name, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`urban-planning.${name} not registered`);
  const virtualArtifact = { id: null, domain: "urban-planning", type: "domain_action", data: input, meta: {} };
  return fn({}, virtualArtifact, input);
}

const SAVED = {};
before(() => {
  SAVED.CENSUS_API_KEY = process.env.CENSUS_API_KEY;
  SAVED.HUD_API_TOKEN = process.env.HUD_API_TOKEN;
  registerUrbanplanningActions(registerLensAction);
});
afterEach(() => {
  if (SAVED.CENSUS_API_KEY === undefined) delete process.env.CENSUS_API_KEY;
  else process.env.CENSUS_API_KEY = SAVED.CENSUS_API_KEY;
  if (SAVED.HUD_API_TOKEN === undefined) delete process.env.HUD_API_TOKEN;
  else process.env.HUD_API_TOKEN = SAVED.HUD_API_TOKEN;
});

describe("urban-planning key-configuration messages (FIX-urban-planning-001)", () => {
  it("census-acs-county without a key speaks the not-configured message and never fetches", async () => {
    delete process.env.CENSUS_API_KEY;
    const res = await call("census-acs-county", { stateFips: "36", countyFips: "061" });
    assert.equal(res.ok, false);
    assert.equal(res.error, "Census API key not configured");
  });

  it("with a key set, the gate opens — the result is a fetch outcome, not the not-configured message", async () => {
    process.env.CENSUS_API_KEY = "test-key-not-real";
    const res = await call("census-acs-county", { stateFips: "36", countyFips: "061" });
    assert.notEqual(res.error, "Census API key not configured");
    // Under the no-egress preload the fetch cannot succeed; any other
    // outcome (an unreachable error, or a refusal) proves the gate is
    // the key's presence rather than a hard-coded refusal.
    assert.equal(res.ok, false);
    assert.match(String(res.error || ""), /census/);
  });

  it("hud-income-limits without a token names the missing token", async () => {
    delete process.env.HUD_API_TOKEN;
    const res = await call("hud-income-limits", { stateAbbr: "NY", countyFips: "061" });
    assert.equal(res.ok, false);
    assert.match(String(res.error || ""), /HUD_API_TOKEN/);
  });
});
