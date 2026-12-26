import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { landDungeonRegistry, createHold, holdEvent, claimHoldLoot }
  from "../../server/lib/concordia-dungeon-hold.js";
import { createContainer } from "../../server/lib/concordia-containers.js";
describe("AD-A29 dungeon hold flow", () => {
  it("per-land registry honest-empty; encounters unassigned named", () => {
    const reg = landDungeonRegistry(["tunya", "crime", "cyber"]);
    assert.equal(reg.counts.landsWithDungeons, 0);
    assert.ok(reg.lands.every((l) => l.honestEmpty && l.missing));
    assert.deepEqual(reg.unassignedEncounters.sort(),
      ["hollow_warden", "tide_colossus"]);
    const withLand = landDungeonRegistry(["tunya"],
      { TEST_d: { id: "TEST_d", land: "tunya" } });
    assert.deepEqual(withLand.lands[0].dungeons, ["TEST_d"]);
  });
  it("hold/wave/complete machine; loot locked until complete (G08)", () => {
    assert.equal(createHold({ dungeonId: "TEST_d" }).reason, "waves-required");
    const { hold } = createHold({ dungeonId: "TEST_d", waves: 2,
      lootCapacity: 4, lootRows: [{ item_id: "wood", quantity: 3 }] });
    const bag = createContainer({ id: "TEST_bag", capacity: 4 }).container;
    assert.equal(claimHoldLoot(hold, bag, { itemId: "wood" }).reason,
      "loot-locked-until-complete");
    assert.equal(holdEvent(hold, "waveCleared").ok, false);
    assert.equal(holdEvent(hold, "start").status, "holding");
    assert.equal(holdEvent(hold, "waveCleared").status, "holding");
    assert.equal(holdEvent(hold, "waveCleared").status, "complete");
    assert.equal(holdEvent(hold, "start").ok, false);
    const claim = claimHoldLoot(hold, bag, { itemId: "wood", quantity: 2 });
    assert.equal(claim.ok, true);
    assert.equal(bag.rows[0].quantity, 2);
    assert.equal(claim.loot.rows[0].quantity, 1);
    const wiped = createHold({ dungeonId: "TEST_d2", waves: 1,
      lootCapacity: 1 }).hold;
    holdEvent(wiped, "start");
    assert.equal(holdEvent(wiped, "partyWipe").status, "failed");
    assert.equal(claimHoldLoot(wiped, bag, { itemId: "wood" }).ok, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayDungeonHold, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.dungeonHold': false/);
  });
});
