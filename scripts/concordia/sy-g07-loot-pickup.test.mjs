import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createDropRegistry, registerDrop, claimPickup, PICKUP_TUNING }
  from "../../server/lib/concordia-loot-pickup.js";
import { createInventory } from "../../server/lib/concordia-inventory-model.js";
function setup() {
  const reg = createDropRegistry();
  registerDrop(reg, { dropId: "TEST-drop-1", deathId: "hostile:TEST",
    item_id: "hide", quantity: 2, rarity: "common", x: 100, z: 100,
    ownerId: "TEST-owner", nowMs: 0 });
  return reg;
}
describe("SY-G07 loot pickup -> inventory", () => {
  it("claim atomic + idempotent; second claimer refused", () => {
    const reg = setup();
    const inv = createInventory([]);
    const args = { dropId: "TEST-drop-1", claimId: "TEST-claim-1",
      userId: "TEST-owner", playerPos: { x: 101, z: 100 },
      inventory: inv, nowMs: 1000 };
    const r = claimPickup(reg, args);
    assert.deepEqual([r.ok, r.item_id, r.quantity], [true, "hide", 2]);
    assert.equal(inv.rows[0].quantity, 2);
    const replay = claimPickup(reg, args);
    assert.equal(replay.already, true);
    assert.equal(inv.rows[0].quantity, 2); // not double-added
    const second = claimPickup(reg, { ...args, claimId: "TEST-claim-2",
      inventory: createInventory([]) });
    assert.equal(second.reason, "already-claimed");
    assert.equal(registerDrop(reg, { dropId: "TEST-drop-1", item_id: "hide",
      quantity: 2, x: 0, z: 0 }).already, true);
  });
  it("ownership window + distance enforced, tuning-pending named", () => {
    const reg = setup();
    const inv = createInventory([]);
    const thief = claimPickup(reg, { dropId: "TEST-drop-1",
      claimId: "TEST-c3", userId: "TEST-other",
      playerPos: { x: 100, z: 100 }, inventory: inv, nowMs: 1000 });
    assert.deepEqual([thief.reason, thief.tuningPending],
      ["owner-window", true]);
    const far = claimPickup(reg, { dropId: "TEST-drop-1",
      claimId: "TEST-c4", userId: "TEST-owner",
      playerPos: { x: 200, z: 100 }, inventory: inv, nowMs: 1000 });
    assert.equal(far.reason, "out-of-range");
    const afterWindow = claimPickup(reg, { dropId: "TEST-drop-1",
      claimId: "TEST-c5", userId: "TEST-other",
      playerPos: { x: 100, z: 100 }, inventory: inv,
      nowMs: PICKUP_TUNING.ownerWindowMs + 1 });
    assert.equal(afterWindow.ok, true); // window lapsed: open loot
    assert.equal(PICKUP_TUNING.tuningPending, true);
  });
  it("inventory-full leaves drop unclaimed honest", () => {
    const reg = setup();
    const full = createInventory(Array.from({ length: 24 }, (_, i) =>
      ({ item_id: "TEST-item-" + i, quantity: 1, quality: 50 })));
    const r = claimPickup(reg, { dropId: "TEST-drop-1",
      claimId: "TEST-c6", userId: "TEST-owner",
      playerPos: { x: 100, z: 100 }, inventory: full, nowMs: 1000 });
    assert.equal(r.reason, "inventory-full");
    assert.equal(reg.drops.get("TEST-drop-1").claimedBy, null);
    const retry = claimPickup(reg, { dropId: "TEST-drop-1",
      claimId: "TEST-c7", userId: "TEST-owner",
      playerPos: { x: 100, z: 100 }, inventory: createInventory([]),
      nowMs: 2000 });
    assert.equal(retry.ok, true);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ LootPickup, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.loot\.pickup': false/);
  });
});
