import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRequire } from "node:module";
const Database = createRequire(new URL("../../server/package.json", import.meta.url))("better-sqlite3");
import { listCookingRecipes, planCook, recipeEffects }
  from "../../server/lib/concordia-cooking.js";
import { executeCraftPlan } from "../../server/lib/concordia-craft-path.js";
const stew = { id: "TEST-stew", title: "TEST Stew",
  data: { output_type: "consumable", output_item: "TEST-stew-dish", shelfLifeHours: 48,
    resource_requirements: [{ resource_id: "herb", quantity: 2 }],
    effects: [{ effect_id: "stamina_regen", magnitude: 1.5, durationMs: 300000 },
              { effect_id: "TEST-bad", magnitude: "x", durationMs: 1000 }] } };
const ingot = { id: "TEST-ingot", data: { output_type: "item",
  resource_requirements: [{ resource_id: "iron_ore", quantity: 2 }] } };
describe("SY-G14 cooking", () => {
  it("list only from real recipe data; honest empty; audit pinned", () => {
    assert.match(read("server/lib/ecosystem/cook-engine.js"), /cookRecipe/);
    assert.match(read("server/lib/ecosystem/cook-engine.js"), /applyConsumable/);
    assert.match(read("server/migrations/095_inventory_spoilage_and_effects.js"),
      /user_active_effects/);
    const list = listCookingRecipes([stew, ingot]);
    assert.equal(list.entries.length, 1);
    assert.equal(list.entries[0].effects.length, 1); // bad effect dropped named
    assert.equal(list.entries[0].droppedEffects[0].reason, "invalid-magnitude");
    assert.equal(list.excluded[0].id, "TEST-ingot");
    const empty = listCookingRecipes([ingot]);
    assert.deepEqual([empty.empty, empty.entries.length], [true, 0]);
    assert.match(empty.emptyReason, /none invented/);
  });
  it("planCook atomic on TEST db; absent effects = null, no invented buff", () => {
    const plan = planCook({ recipe: stew,
      inventoryRows: [{ item_id: "herb", quantity: 2 }] });
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.effects,
      [{ effect_id: "stamina_regen", magnitude: 1.5, durationMs: 300000 }]);
    const db = new Database(":memory:"); // TEST db
    db.exec(`CREATE TABLE player_inventory (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      item_type TEXT NOT NULL DEFAULT 'material', item_id TEXT NOT NULL,
      item_name TEXT NOT NULL DEFAULT '', quantity INTEGER NOT NULL DEFAULT 1,
      quality INTEGER NOT NULL DEFAULT 50,
      acquired_at INTEGER NOT NULL DEFAULT (unixepoch()))`);
    db.prepare(`INSERT INTO player_inventory (id, user_id, item_id, quantity)
      VALUES ('TEST-h', 'TEST-user', 'herb', 2)`).run();
    assert.deepEqual(plan.produce, { item_id: "TEST-stew-dish", quantity: 1 });
    const r = executeCraftPlan(db, "TEST-user", plan, { newRowId: "TEST-dish" });
    assert.equal(r.ok, true);
    assert.equal(db.prepare(`SELECT COALESCE(SUM(quantity),0) AS t
      FROM player_inventory WHERE item_id = 'herb'`).get().t, 0);
    db.close();
    const plain = { id: "TEST-plain", data: { output_type: "food",
      resource_requirements: [{ resource_id: "herb", quantity: 1 }] } };
    const p2 = planCook({ recipe: plain,
      inventoryRows: [{ item_id: "herb", quantity: 1 }] });
    assert.equal(p2.effects, null);
    assert.match(p2.effectsNote, /no buff invented/);
    assert.equal(planCook({ recipe: ingot, inventoryRows: [] }).reason,
      "not-a-cooking-recipe-in-its-data");
    assert.equal(recipeEffects({}).effects, null);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearCooking, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.cooking': false/);
  });
});
