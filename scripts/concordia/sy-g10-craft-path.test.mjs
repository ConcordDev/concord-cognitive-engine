import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRequire } from "node:module";
const Database = createRequire(new URL("../../server/package.json", import.meta.url))("better-sqlite3");
import { planCraft, executeCraftPlan }
  from "../../server/lib/concordia-craft-path.js";
const recipe = { id: "TEST-recipe", title: "TEST Ingot",
  data: { output_type: "item", output_item: "iron_ingot", resource_requirements: [
    { resource_id: "iron_ore", quantity: 2 },
    { resource_id: "wood", quantity: 1 } ] } };
function testDb() {
  const db = new Database(":memory:"); // TEST db, real migration-050 shape
  db.exec(`CREATE TABLE player_inventory (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
    item_type TEXT NOT NULL DEFAULT 'material', item_id TEXT NOT NULL,
    item_name TEXT NOT NULL DEFAULT '', quantity INTEGER NOT NULL DEFAULT 1,
    quality INTEGER NOT NULL DEFAULT 50,
    acquired_at INTEGER NOT NULL DEFAULT (unixepoch()))`);
  const ins = db.prepare(`INSERT INTO player_inventory
    (id, user_id, item_id, quantity) VALUES (?, 'TEST-user', ?, ?)`);
  ins.run("TEST-r1", "iron_ore", 3); ins.run("TEST-r2", "wood", 1);
  return db;
}
describe("SY-G10 server craft path", () => {
  it("reuse audit pinned: execute route + 410 sim route + no Sparks in engine", () => {
    assert.match(read("server/routes/crafting.js"), /"\/execute"/);
    assert.match(read("server/routes/world.js"), /use_crafting_execute/);
    assert.doesNotMatch(read("server/lib/crafting/craft-engine.js"), /sparks/i);
    const plan = planCraft({ recipe, inventoryRows: [
      { item_id: "iron_ore", quantity: 3 }, { item_id: "wood", quantity: 1 }] });
    assert.equal(plan.ok, true); assert.equal(plan.sparksCost, null);
    assert.deepEqual(plan.produce, { item_id: "iron_ingot", quantity: 1 });
  });
  it("atomic TEST-db consume/produce; shortage rolls back everything", () => {
    const db = testDb();
    const plan = planCraft({ recipe, inventoryRows: [
      { item_id: "iron_ore", quantity: 3 }, { item_id: "wood", quantity: 1 }] });
    const r = executeCraftPlan(db, "TEST-user", plan, { newRowId: "TEST-out" });
    assert.equal(r.ok, true);
    const q = (id) => db.prepare(
      "SELECT COALESCE(SUM(quantity),0) AS t FROM player_inventory WHERE item_id = ?")
      .get(id).t;
    assert.deepEqual([q("iron_ore"), q("wood"), q("iron_ingot")], [1, 0, 1]);
    // Second craft: wood gone -> plan refuses; forced plan rolls back.
    assert.equal(planCraft({ recipe, inventoryRows: [
      { item_id: "iron_ore", quantity: 1 }] }).reason, "insufficient-resources");
    const forced = executeCraftPlan(db, "TEST-user", plan, { newRowId: "TEST-out2" });
    assert.deepEqual([forced.ok, forced.rolledBack], [false, true]);
    assert.deepEqual([q("iron_ore"), q("iron_ingot")], [1, 1]); // untouched
    db.close();
  });
  it("unknown output refused, never invented", () => {
    const plan = planCraft({ recipe: { id: "TEST-noout",
      data: { resource_requirements: [{ resource_id: "wood", quantity: 1 }] } },
      inventoryRows: [{ item_id: "wood", quantity: 1 }] });
    assert.equal(plan.outputKnown, false);
    const db = testDb();
    assert.equal(executeCraftPlan(db, "TEST-user", plan).reason, "output-unknown");
    db.close();
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearCraftPath, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.craftPath': false/);
  });
});
