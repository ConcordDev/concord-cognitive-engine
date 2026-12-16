// KEY-SWEEP (ENVIRONMENT + CIVIC group, 2026-12-01) — society / World Bank.
// Two defects, both verified against the live service from this seat:
// (a) COMMON_INDICATORS.co2EmissionsPerCapita named EN.ATM.CO2E.PC,
//     which the World Bank has archived — its data endpoint answers
//     HTTP 200 with "The indicator was not found. It may have been
//     deleted or archived." The live successor is EN.GHG.CO2.PC.CE.AR5
//     (real values served, e.g. USA 2022 = 14.42).
// (b) World Bank refusals arrive as HTTP 200 with a one-element
//     [{ message: [{ value }] }] array. wb-indicator and wb-country
//     surface that text; wb-compare, wb-bubble-frames, wb-choropleth
//     and wb-region-rankings read json[1] blind and reported SUCCESS
//     with empty results — a silent wrong answer, not the service's
//     error. The guards now return the refusal in the Bank's words.
// Pristine control: leg 1 fails (ok:true, 0 points); leg 2 fails (the
// request names the archived code); leg 3 fails (ok:true, 0 rows).

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import registerSocietyActions from "../domains/society.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  assert.equal(domain, "society", `unexpected domain: ${domain}`);
  ACTIONS.set(name, fn);
}
function call(name, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`society.${name} not registered`);
  return fn({ actor: { userId: "sweep" } }, input);
}

const WB_ERROR = [{ message: [{ id: "120", key: "Invalid value", value: "The provided parameter value is not valid" }] }];
const seenUrls = [];
let mode = "error";
const transport = async (url) => {
  seenUrls.push(String(url));
  if (mode === "data") {
    return {
      ok: true, status: 200,
      json: async () => ([
        { page: 1, pages: 1, per_page: 70, total: 1 },
        [{ country: { id: "US", value: "United States" }, countryiso3code: "USA", date: "2022", value: 14.42 }],
      ]),
    };
  }
  return { ok: true, status: 200, json: async () => WB_ERROR };
};

before(() => {
  registerSocietyActions(register);
  __setPublicFetchTestTransport(transport);
});
after(() => {
  __setPublicFetchTestTransport(null);
  clearExternalFetchCache();
});

describe("society World Bank refusal surfacing (key-sweep)", () => {
  it("wb-compare returns the Bank's refusal instead of an empty success", async () => {
    mode = "error";
    const res = await call("wb-compare", { countries: ["USA", "GBR"], indicator: "XX.INVALID.999" });
    assert.equal(res.ok, false, JSON.stringify(res));
    assert.match(String(res.error || ""), /The provided parameter value is not valid/);
  });

  it("the co2EmissionsPerCapita alias requests the live successor code", async () => {
    mode = "data";
    seenUrls.length = 0;
    const res = await call("wb-indicator", { country: "USA", indicator: "co2EmissionsPerCapita" });
    assert.equal(res.ok, true, JSON.stringify(res));
    const url = seenUrls.find((u) => u.includes("/indicator/")) || "";
    assert.match(url, /EN\.GHG\.CO2\.PC\.CE\.AR5/);
    assert.doesNotMatch(url, /EN\.ATM\.CO2E\.PC/);
  });

  it("wb-region-rankings returns the Bank's refusal instead of empty rankings", async () => {
    mode = "error";
    const res = await call("wb-region-rankings", { indicator: "XX.INVALID.999" });
    assert.equal(res.ok, false, JSON.stringify(res));
    assert.match(String(res.error || ""), /The provided parameter value is not valid/);
  });
});
