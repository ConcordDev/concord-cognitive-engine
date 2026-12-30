import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerGovernmentActions from "../domains/government.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`government.${name}`);
  assert.ok(fn, `government.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerGovernmentActions(register); });

let savedKey;
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  savedKey = process.env.DATA_GOV_API_KEY;
  process.env.DATA_GOV_API_KEY = "test-key";
  __setPublicFetchTestTransport(async () => { throw new Error("network disabled"); });
});
afterEach(() => {
  if (savedKey === undefined) delete process.env.DATA_GOV_API_KEY;
  else process.env.DATA_GOV_API_KEY = savedKey;
  __setPublicFetchTestTransport(null);
});

const ctx = { actor: { userId: "user_a" }, userId: "user_a" };

function ok503() {
  return {
    ok: false,
    status: 503,
    text: async () => JSON.stringify({ error: { message: "no healthy upstream" } }),
  };
}

function okResults() {
  return {
    ok: true,
    json: async () => ({
      result: {
        count: 1,
        results: [{
          id: "parks-1",
          name: "national-parks",
          title: "National Parks Dataset",
          organization: { title: "National Park Service" },
          notes: "Parks data",
          resources: [{ url: "https://example.com/parks.csv", format: "CSV" }],
          metadata_modified: "2026-01-01T00:00:00Z",
        }],
      },
    }),
  };
}

describe("government.open-data-search retry (FIX-government-008)", () => {
  it("a transient 503 is retried once and the search returns results", async () => {
    let calls = 0;
    __setPublicFetchTestTransport(async (url) => {
      calls += 1;
      assert.match(String(url), /api\.gsa\.gov\/technology\/datagov\/v3\/action\/package_search\?q=parks/);
      return calls === 1 ? ok503() : okResults();
    });
    const r = await call("open-data-search", ctx, { query: "parks" });
    assert.equal(calls, 2);
    assert.equal(r.ok, true);
    assert.equal(r.result.total, 1);
    assert.equal(r.result.results[0].title, "National Parks Dataset");
  });

  it("a 503 that persists across the retry is refused plainly, gateway words not echoed", async () => {
    let calls = 0;
    __setPublicFetchTestTransport(async () => { calls += 1; return ok503(); });
    const r = await call("open-data-search", ctx, { query: "parks" });
    assert.equal(calls, 2);
    assert.equal(r.ok, false);
    assert.equal(r.error, "Open data search was refused by data.gov (HTTP 503). Nothing is invented in its place.");
  });

  it("a 403 (invalid key) is not retried", async () => {
    let calls = 0;
    __setPublicFetchTestTransport(async () => {
      calls += 1;
      return {
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ error: { message: "An invalid api_key was supplied." } }),
      };
    });
    const r = await call("open-data-search", ctx, { query: "parks" });
    assert.equal(calls, 1);
    assert.equal(r.ok, false);
    assert.match(r.error, /HTTP 403/);
  });
});
