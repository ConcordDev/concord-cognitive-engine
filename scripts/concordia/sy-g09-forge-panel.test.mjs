import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildForgePanel, normalizeRecipe }
  from "../../server/lib/concordia-forge-panel.js";
describe("SY-G09 forge/fabrication panel", () => {
  it("real authored chains.json normalizes; steps preserved, station null", () => {
    const chains = JSON.parse(read(
      "content/world/concordia-hub/recipes/chains.json")).chains;
    assert.ok(chains.length > 0);
    const panel = buildForgePanel({ recipes: chains, inventoryRows: [] });
    assert.equal(panel.entries.length, chains.length);
    assert.equal(panel.entries[0].outputItem, chains[0].output_item);
    assert.equal(panel.entries[0].steps.length, chains[0].steps.length);
    assert.equal(panel.entries[0].station, null); // not assumed
    assert.equal(panel.entries[0].canCraftKnown, false); // chain has no req list
  });
  it("recipe-DTU shape: have/need vs real inventory, canCraft exact", () => {
    assert.match(read("server/lib/crafting/craft-engine.js"), /resource_requirements/);
    const recipe = { id: "TEST-recipe", title: "TEST Ingot",
      data: { output_type: "item", resource_requirements: [
        { resource_id: "iron_ore", quantity: 2 },
        { resource_id: "wood", quantity: 1 } ] } };
    const short = buildForgePanel({ recipes: [recipe],
      inventoryRows: [{ item_id: "iron_ore", quantity: 1 },
                      { item_id: "wood", quantity: 3 }] });
    assert.equal(short.entries[0].canCraft, false);
    assert.deepEqual(short.entries[0].needs.map((n) => [n.have, n.enough]),
      [[1, false], [3, true]]);
    const enough = buildForgePanel({ recipes: [recipe],
      inventoryRows: [{ item_id: "iron_ore", quantity: 2 },
                      { item_id: "wood", quantity: 1 }] });
    assert.equal(enough.entries[0].canCraft, true);
  });
  it("honest empty + malformed rejected by name; SY-G02 labelled", () => {
    const empty = buildForgePanel({ recipes: [] });
    assert.deepEqual([empty.empty, empty.entries.length], [true, 0]);
    assert.match(empty.emptyReason, /invents none/);
    assert.equal(normalizeRecipe({ id: "TEST-x" }).reason, "no-requirements-or-steps");
    assert.equal(normalizeRecipe({ id: "TEST-y",
      resource_requirements: [{ quantity: 1 }] }).reason, "malformed-requirement");
    assert.match(read("server/lib/concordia-forge-panel.js"), /SY-G02/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearForgePanel, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.forgePanel': false/);
  });
});
