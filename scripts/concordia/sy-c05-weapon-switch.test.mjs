import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createSwitchState, beginSwitch, tickSwitch, cancelSwitch, SWITCH_TUNING }
  from "../../server/lib/concordia-weapon-switch.js";
// Real player_inventory row shape (combat/loadout.js). TEST rows labelled.
const INV = [
  { id: "inv-1", item_name: "TEST sword", weapon_class: "sword", handedness: "either" },
  { id: "inv-2", item_name: "TEST greatsword", weapon_class: "greatsword", handedness: "two" },
  { id: "inv-3", item_name: "TEST apple", weapon_class: null, handedness: "either" },
];
describe("SY-C05 weapon switching", () => {
  it("switch state machine: begin -> due tick completes, early tick does not", () => {
    const s = createSwitchState({ right: "inv-0" });
    const r = beginSwitch(s, { slot: "right", itemId: "inv-1", inventory: INV, nowMs: 1000 });
    assert.equal(r.ok, true); assert.equal(s.phase, "switching");
    assert.equal(s.equipped.right, "inv-0"); // old weapon until complete
    assert.equal(tickSwitch(s, 1000 + SWITCH_TUNING.switchMs - 1).completed, false);
    const done = tickSwitch(s, 1000 + SWITCH_TUNING.switchMs);
    assert.equal(done.completed, true); assert.equal(s.equipped.right, "inv-1");
    assert.equal(tickSwitch(s, 99999).completed, false); // idempotent
    assert.equal(SWITCH_TUNING.tuningPending, true);
  });
  it("rejects unowned / non-weapon / wrong-handed / duplicate / concurrent", () => {
    const s = createSwitchState({ right: "inv-1" });
    assert.equal(beginSwitch(s,{slot:"right",itemId:"nope",inventory:INV,nowMs:0}).reason,"not-owned");
    assert.equal(beginSwitch(s,{slot:"left",itemId:"inv-3",inventory:INV,nowMs:0}).reason,"not-a-weapon");
    assert.equal(beginSwitch(s,{slot:"right",itemId:"inv-2",inventory:INV,nowMs:0}).reason,"two-handed-needs-two-hand-slot");
    assert.equal(beginSwitch(s,{slot:"two_hand",itemId:"inv-1",inventory:INV,nowMs:0}).reason,"not-two-handed");
    assert.equal(beginSwitch(s,{slot:"right",itemId:"inv-1",inventory:INV,nowMs:0}).reason,"already-equipped");
    assert.equal(beginSwitch(s,{slot:"bogus",itemId:"inv-1",inventory:INV,nowMs:0}).reason,"unknown-slot");
    beginSwitch(s,{slot:"two_hand",itemId:"inv-2",inventory:INV,nowMs:0});
    assert.equal(beginSwitch(s,{slot:"left",itemId:"inv-1",inventory:INV,nowMs:10}).reason,"switch-in-progress");
    tickSwitch(s, SWITCH_TUNING.switchMs);
    assert.deepEqual(s.equipped, { right: null, left: null, two_hand: "inv-2" });
  });
  it("cancel keeps old weapon; unequip works; SY-C04 dep + flag off pinned", () => {
    const s = createSwitchState({ right: "inv-1" });
    beginSwitch(s,{slot:"right",itemId:null,inventory:INV,nowMs:0});
    assert.equal(cancelSwitch(s,"hit").equipped.right, "inv-1");
    beginSwitch(s,{slot:"right",itemId:null,inventory:INV,nowMs:0});
    tickSwitch(s, SWITCH_TUNING.switchMs);
    assert.equal(s.equipped.right, null);
    assert.match(read("server/lib/concordia-weapon-switch.js"), /SY-C04/);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatWeaponSwitch, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.weaponSwitch': false/);
  });
});
