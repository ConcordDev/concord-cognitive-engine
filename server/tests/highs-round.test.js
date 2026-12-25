import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { authoredTaxonomy } from "../lib/species-taxonomy.js";
import registerCreatures from "../domains/creatures.js";
import registerFitness from "../domains/fitness.js";

const actions = new Map();
function register(domain, name, fn) { actions.set(`${domain}.${name}`, fn); }
function call(domain, name, ctx, params = {}) {
  const fn = actions.get(`${domain}.${name}`);
  assert.ok(fn, `${domain}.${name}`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
const owner = { actor: { userId: "owner" }, userId: "owner" };
const other = { actor: { userId: "other" }, userId: "other" };

before(() => {
  registerCreatures(register);
  registerFitness(register);
});
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
});

describe("highs round", () => {
  it("refuses a species id that is not in the authored catalog", async () => {
    assert.equal(authoredTaxonomy("not-a-real-species"), null);
    assert.equal(authoredTaxonomy("wolf").clade, "mammal");
    const missing = await actions.get("creatures.taxonomy")({}, { species_id: "not-a-real-species" });
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, "unknown_species");
    const wolf = await actions.get("creatures.taxonomy")({}, { species_id: "wolf" });
    assert.equal(wolf.ok, true);
    assert.equal(wolf.taxonomy.topology, "quadruped");
  });
});
