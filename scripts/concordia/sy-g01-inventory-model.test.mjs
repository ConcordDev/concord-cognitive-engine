import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createInventory, addItem, removeItem, totalWeight, MAX_SLOTS, catalogWeight }
  from "../../server/lib/concordia-inventory-model.js";
describe("SY-G01 inventory model", () => {
  it("MAX_SLOTS cites the real route rule; stacking respects quality", () => {
    assert.match(read("server/routes/world.js"), /const MAX_SLOTS = 24/);
    assert.equal(MAX_SLOTS, 24);
    const inv = createInventory([
      { id: "TEST-1", item_id: "wood", item_name: "Wood", quantity: 3, quality: 50 },
      { id: "TEST-2", item_id: "wood", item_name: "Wood", quantity: 2, quality: 50 },
      { id: "TEST-3", item_id: "wood", item_name: "Wood", quantity: 1, quality: 90 },
    ]);
    assert.equal(inv.rows.length, 2); // same-quality stacked, quality 90 separate
    assert.equal(inv.rows[0].quantity, 5);
  });
  it("full inventory refuses new stacks honestly, stacking still works", () => {
    const rows = Array.from({ length: 24 }, (_, i) =>
      ({ item_id: "TEST-item-" + i, quantity: 1, quality: 50 }));
    const inv = createInventory(rows);
    assert.equal(addItem(inv, { item_id: "TEST-new", quantity: 1 }).reason, "inventory-full");
    assert.equal(addItem(inv, { item_id: "TEST-item-0", quantity: 4 }).ok, true);
    assert.equal(removeItem(inv, "TEST-item-0", 99).reason, "invalid-quantity");
    assert.equal(removeItem(inv, "TEST-item-0", 5).remaining, 0);
    assert.equal(inv.rows.length, 23);
  });
  it("weight only from real catalog; unknown is null + named, limit null", () => {
    assert.equal(catalogWeight("wood"), 1.0);   // RESOURCE_CATALOG wood weight
    assert.equal(catalogWeight("iron-ore"), 2.4); // market-id alias -> iron_ore
    assert.equal(catalogWeight("TEST-uncatalogued"), null);
    const inv = createInventory([
      { item_id: "wood", quantity: 2 }, { item_id: "TEST-uncatalogued", quantity: 1 }]);
    const w = totalWeight(inv);
    assert.equal(w.known, 2.0); assert.deepEqual(w.unknownItemIds, ["TEST-uncatalogued"]);
    assert.equal(w.complete, false); assert.equal(w.limit, null); assert.equal(w.overLimit, null);
    assert.match(read("server/lib/concordia-inventory-model.js"), /GATE-2/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearInventoryModel, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.inventoryModel': false/);
  });
});
