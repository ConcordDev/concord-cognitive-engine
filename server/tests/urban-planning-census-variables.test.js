// FIX-urban-planning-001 (variables + error-text build, desk diagnosis
// GB-1618) — census-acs-county asked Census for B08303_014E and
// B08303_015E, which do not exist: the B08303 table ends at _013E
// (verified against api.census.gov's published B08303 group metadata,
// 2026-12-01: _012E = 60–89 minutes, _013E = 90 or more minutes).
// Census answered 400 and the lens dropped the error body, so the
// failure read "census unreachable: census 400" and masqueraded as a
// missing API key for a full day. These legs pin (1) the request asks
// only for variables that exist and computes the 60+ minute share
// from _012 + _013, and (2) a Census refusal surfaces Census's own
// error text. Pristine control: leg 1 fails (the URL names _014/_015
// and the computed share reads the missing fields as 0); leg 2 fails
// (the error is the bare "census unreachable: census 400").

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

const HEADERS = [
  "B01003_001E", "B19013_001E", "B01002_001E",
  "B15003_022E", "B15003_023E", "B15003_024E", "B15003_025E", "B15003_001E",
  "B25003_002E", "B25003_003E",
  "B08303_001E", "B08303_012E", "B08303_013E",
  "NAME", "state", "county",
];
const ROW = [
  "1500000", "90000", "38.5",
  "300000", "120000", "30000", "15000", "800000",
  "300000", "500000",
  "1000", "200", "75",
  "New York County, New York", "36", "061",
];

const SAVED = {};
let realFetch;
before(() => {
  SAVED.CENSUS_API_KEY = process.env.CENSUS_API_KEY;
  realFetch = globalThis.fetch;
  registerUrbanplanningActions(registerLensAction);
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (SAVED.CENSUS_API_KEY === undefined) delete process.env.CENSUS_API_KEY;
  else process.env.CENSUS_API_KEY = SAVED.CENSUS_API_KEY;
});

describe("urban-planning census variables + error text (FIX-urban-planning-001)", () => {
  it("requests only variables that exist and computes the 60+ min commute share from _012 + _013", async () => {
    process.env.CENSUS_API_KEY = "test-key-not-real";
    let seenUrl = "";
    globalThis.fetch = async (url) => {
      seenUrl = String(url);
      return { ok: true, status: 200, json: async () => [HEADERS, ROW] };
    };
    const res = await call("census-acs-county", { stateFips: "36", countyFips: "061" });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.match(seenUrl, /B08303_012E/);
    assert.match(seenUrl, /B08303_013E/);
    assert.doesNotMatch(seenUrl, /B08303_014E|B08303_015E/);
    // (200 + 75) / 1000 = 27.5%
    assert.equal(res.result.longCommutePct, 27.5);
  });

  it("a Census refusal surfaces Census's own error text", async () => {
    process.env.CENSUS_API_KEY = "test-key-not-real";
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      text: async () => "error: unknown variable 'B08303_014E'",
    });
    const res = await call("census-acs-county", { stateFips: "36", countyFips: "061" });
    assert.equal(res.ok, false);
    assert.match(String(res.error || ""), /unknown variable/);
    assert.match(String(res.error || ""), /400/);
  });
});
