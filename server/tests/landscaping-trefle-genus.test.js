// Landscaping trefle-plant pin — genus/family normalize to name strings.
//
// Failure shape (R2 batch check part 1, 2026-12-03): clicking a
// species crashed the lens with React #31 (object with keys
// {id, name, common_name, slug, links} rendered as a child) and
// recovery lost the search results. The Trefle detail endpoint
// returns genus as a taxonomy object; the handler passed it through
// raw and the detail view renders it as text.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import registerLandscapingActions from "../domains/landscaping.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  assert.equal(domain, "landscaping");
  ACTIONS.set(name, fn);
}

const realFetch = globalThis.fetch;
const realKey = process.env.TREFLE_API_KEY;

describe("landscaping trefle-plant — taxonomy objects normalize", () => {
  before(() => {
    registerLandscapingActions(register);
    process.env.TREFLE_API_KEY = "test-key";
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          id: 123,
          common_name: "Lavender",
          scientific_name: "Lavandula angustifolia",
          family: { id: 7, name: "Lamiaceae", common_name: "Mint family", slug: "lamiaceae", links: {} },
          genus: { id: 42, name: "Lavandula", common_name: "Lavender", slug: "lavandula", links: {} },
          image_url: null,
          main_species: { edible: false, edible_part: [], growth: {}, specifications: {} },
        },
      }),
    });
  });
  after(() => {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.TREFLE_API_KEY;
    else process.env.TREFLE_API_KEY = realKey;
  });

  it("genus and family come back as name strings, not objects", async () => {
    const fn = ACTIONS.get("trefle-plant");
    assert.ok(fn, "trefle-plant registered");
    const out = await fn({}, { id: null, domain: "landscaping", type: "domain_action", data: { id: 123 }, meta: {} }, { id: 123 });
    assert.equal(out.ok, true);
    assert.equal(out.result.genus, "Lavandula");
    assert.equal(out.result.family, "Lamiaceae");
    assert.equal(typeof out.result.genus, "string");
    assert.equal(typeof out.result.family, "string");
  });
});
