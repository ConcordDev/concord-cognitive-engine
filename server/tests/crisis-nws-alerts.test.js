// KEY-SWEEP (ENVIRONMENT + CIVIC group, 2026-12-01) — crisis / NWS.
// (a) FAIL, live-verified: crisis.map's NWS alerts URL carried
// "&limit=200", but api.weather.gov's alerts/active does not
// recognize a limit parameter — it answers 400 problem+json
// ("Query parameter \"limit\" is not recognized", replayed from
// this seat against the real service). The map's per-source catch
// filed the failure as a bare "HTTP 400" (the shared throw drops
// the body), so the crisis map's weather-alerts layer was
// silently dead while the action reported success. The fix drops
// the parameter; the consumer already slices the default page.
// This pin's transport mimics the real service (400 when limit is
// present, a feature when it is not). Pristine control: both legs
// fail (sources.nws is never set; nwsError carries the 400).

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import registerCrisisMacros from "../domains/crisis.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }

const FEATURE = {
  id: "urn:oid:2.49.0.1.840.0.test",
  type: "Feature",
  geometry: { type: "Point", coordinates: [-74.006, 40.7128] },
  properties: {
    id: "urn:oid:2.49.0.1.840.0.test",
    event: "Winter Storm Warning",
    severity: "Severe",
    headline: "Winter Storm Warning issued for New York",
    areaDesc: "New York (Manhattan)",
    sent: "2026-12-01T10:00:00-05:00",
  },
};

const seenUrls = [];
const transport = async (url) => {
  const u = String(url);
  seenUrls.push(u);
  if (u.includes("api.weather.gov")) {
    if (/[?&]limit=/.test(u)) {
      return {
        ok: false, status: 400,
        json: async () => ({ title: "Bad Request", detail: "Bad Request", parameterErrors: [{ parameter: "query.limit", message: "Query parameter \"limit\" is not recognized" }] }),
        text: async () => "Bad Request",
      };
    }
    return { ok: true, status: 200, json: async () => ({ type: "FeatureCollection", features: [FEATURE] }) };
  }
  // USGS leg: an honest empty feed for this pin's purposes.
  return { ok: true, status: 200, json: async () => ({ type: "FeatureCollection", features: [] }) };
};

before(() => {
  registerCrisisMacros(register);
  __setPublicFetchTestTransport(transport);
});
after(() => {
  __setPublicFetchTestTransport(null);
  clearExternalFetchCache();
});

describe("crisis.map NWS alerts request (key-sweep)", () => {
  it("the alerts request carries no unrecognized parameter and the feature lands on the map", async () => {
    const fn = ACTIONS.get("crisis.map");
    assert.ok(fn, "crisis.map not registered");
    const r = await fn({ actor: { userId: "sweep" } }, {});
    assert.equal(r.ok, true, JSON.stringify(r));
    const nwsUrl = seenUrls.find((u) => u.includes("api.weather.gov")) || "";
    assert.ok(nwsUrl, "the NWS alerts endpoint was called");
    assert.doesNotMatch(nwsUrl, /[?&]limit=/);
    assert.equal(r.result.sources.nws, 1, JSON.stringify(r.result.sources));
    assert.equal(r.result.sources.nwsError, undefined);
    assert.ok(r.result.incidents.some((i) => i.kind === "weather_alert"));
  });
});
