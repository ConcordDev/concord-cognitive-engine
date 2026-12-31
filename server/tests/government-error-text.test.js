// KEY-SWEEP (ENVIRONMENT + CIVIC group, 2026-12-01) — government.
// (a) held everywhere read: Congress v3 URL shapes are canonical,
// NWS point form, USASpending body form (its period parameter was
// this genus's earlier catch), data.gov's GSA CKAN form, Civic v2.
// (b) was partial: budget-breakdown already reads USASpending's
// detail, but the Congress actions reported only "congress.gov
// <status>" and every fetchJsonGov consumer (data.gov search, the
// Google Civic pair, NWS alerts) inherited a bare "HTTP <status>"
// — the services' own error messages were discarded. These legs
// pin the messages surfacing. Pristine control: all three fail
// (the errors are the bare status forms).

import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerGovernmentActions from "../domains/government.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, params = {}) {
  const fn = ACTIONS.get(`government.${name}`);
  assert.ok(fn, `government.${name} not registered`);
  return fn({ actor: { userId: "sweep" }, userId: "sweep" }, { id: null, data: {}, meta: {} }, params);
}

const CONGRESS_403 = {
  ok: false, status: 403,
  json: async () => ({ error: { code: "API_KEY_INVALID", message: "API key invalid or inactive" } }),
  text: async () => JSON.stringify({ error: { code: "API_KEY_INVALID", message: "API key invalid or inactive" } }),
};

before(() => { registerGovernmentActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
afterEach(() => {
  __setPublicFetchTestTransport(null);
  delete process.env.CONGRESS_GOV_API_KEY;
  delete process.env.DATA_GOV_API_KEY;
});

describe("government service-error surfacing (key-sweep)", () => {
  it("bills-list refusal is plain with status, upstream message not echoed", async () => {
    process.env.CONGRESS_GOV_API_KEY = "test-key-not-real";
    globalThis.fetch = async () => CONGRESS_403;
    const r = await call("bills-list", {});
    assert.equal(r.ok, false);
    assert.doesNotMatch(String(r.error || ""), /API key invalid or inactive/);
    assert.match(String(r.error || ""), /refused by congress\.gov \(HTTP 403\)/);
  });

  it("representatives-find refusal is plain with status, upstream message not echoed", async () => {
    process.env.CONGRESS_GOV_API_KEY = "test-key-not-real";
    globalThis.fetch = async () => CONGRESS_403;
    const r = await call("representatives-find", { state: "NY" });
    assert.equal(r.ok, false);
    assert.doesNotMatch(String(r.error || ""), /API key invalid or inactive/);
    assert.match(String(r.error || ""), /refused by congress\.gov \(HTTP 403\)/);
  });

  it("open-data-search names a gateway refusal plainly, gateway words not echoed", async () => {
    process.env.DATA_GOV_API_KEY = "test-key-not-real";
    __setPublicFetchTestTransport(async () => ({
      ok: false, status: 403,
      json: async () => ({ error: { message: "API_KEY_INVALID from gateway" } }),
      text: async () => JSON.stringify({ error: { message: "API_KEY_INVALID from gateway" } }),
    }));
    const r = await call("open-data-search", { query: "bridge loads" });
    const inner = r.result ?? r;
    assert.equal(inner.ok, false);
    assert.match(String(inner.error || ""), /refused by data\.gov \(HTTP 403\)/);
    assert.doesNotMatch(String(inner.error || ""), /API_KEY_INVALID from gateway/);
    assert.doesNotMatch(String(inner.error || ""), /could not reach/);
  });
});
