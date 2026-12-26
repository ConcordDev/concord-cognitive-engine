import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { validateEquip, resolveSlot, EQUIPMENT_SLOTS }
  from "../../server/lib/concordia-equipment-slots.js";
const sword = { id: "TEST-1", item_id: "TEST-sword", weapon_class: "sword", handedness: "either" };
const great = { id: "TEST-2", item_id: "TEST-great", weapon_class: "greatsword", handedness: "two" };
const shield = { id: "TEST-3", item_id: "TEST-shield", weapon_class: "shield", handedness: "left" };
const apple = { id: "TEST-4", item_id: "TEST-apple", weapon_class: null, handedness: "either" };
describe("SY-G03 equipment slots", () => {
  it("slots + aliases cite migration 090 and the route map", () => {
    assert.deepEqual([...EQUIPMENT_SLOTS],
      ["right_hand", "left_hand", "head", "body", "accessory"]);
    assert.match(read("server/migrations/090_dual_hand_loadout.js"), /right_hand_id/);
    assert.match(read("server/routes/world.js"), /EQUIP_SLOT_TO_LOADOUT/);
    assert.equal(resolveSlot("chest"), "body");
    assert.equal(resolveSlot("ring_left"), "accessory");
    assert.equal(resolveSlot("__proto__"), null);
    assert.equal(validateEquip({ slot: "bogus", row: sword }).reason, "unknown-slot");
  });
  it("handedness mirrors equipItem: two-hand both, left-only, clear two-hander", () => {
    const two = validateEquip({ slot: "main_hand", row: great,
      equipped: { right_hand: "TEST-1", left_hand: "TEST-3" } });
    assert.deepEqual([two.equipped.right_hand, two.equipped.left_hand], ["TEST-2", "TEST-2"]);
    assert.equal(validateEquip({ slot: "main_hand", row: shield }).reason, "left_hand_only");
    assert.equal(validateEquip({ slot: "off_hand", row: shield }).ok, true);
    assert.equal(validateEquip({ slot: "main_hand", row: apple }).reason, "not-a-weapon");
    const swap = validateEquip({ slot: "main_hand", row: sword,
      equipped: { right_hand: "TEST-2", left_hand: "TEST-2" } });
    assert.deepEqual([swap.equipped.right_hand, swap.equipped.left_hand], ["TEST-1", null]);
    const un = validateEquip({ slot: "main_hand", row: null,
      equipped: { right_hand: "TEST-2", left_hand: "TEST-2" } });
    assert.deepEqual([un.equipped.right_hand, un.equipped.left_hand], [null, null]);
  });
  it("worn slots straight in, affinity null named, SY-G02 labelled", () => {
    const r = validateEquip({ slot: "chest", row: apple });
    assert.equal(r.ok, true); assert.equal(r.equipped.body, "TEST-4");
    assert.equal(r.affinity, null); assert.match(r.affinityNote, /not invented/);
    assert.match(read("server/lib/concordia-equipment-slots.js"), /SY-G02/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearEquipmentSlots, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.equipmentSlots': false/);
  });
});
