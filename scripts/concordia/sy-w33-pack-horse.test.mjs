import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createPackHorse, leadEvent, followStep, loadCargo, unloadCargo }
  from "../../server/lib/concordia-pack-horse.js";
import { createContainer } from "../../server/lib/concordia-containers.js";
describe("SY-W33 pack horse (lead)", () => {
  it("lead state machine; SY-W32 dep labelled; cargo capacity required", () => {
    assert.equal(createPackHorse({ id: "TEST_h",
      position: { x: 0, z: 0 } }).reason, "capacity-required");
    const { horse } = createPackHorse({ id: "TEST_h",
      position: { x: 0, z: 0 }, cargoCapacity: 4 });
    assert.match(horse.mountDep, /proof-blocked-editor/);
    assert.equal(leadEvent(horse, "follow").ok, false);
    assert.equal(leadEvent(horse, "lead").ok, false);
    assert.equal(leadEvent(horse, "lead", { leaderId: "TEST_u" }).status, "led");
    assert.equal(leadEvent(horse, "follow").status, "following");
    assert.equal(leadEvent(horse, "release").status, "idle");
    assert.equal(horse.leaderId, null);
  });
  it("follow derivation capped by caller speed; cargo G08 round-trip", () => {
    const { horse } = createPackHorse({ id: "TEST_h",
      position: { x: 0, z: 0 }, cargoCapacity: 4 });
    leadEvent(horse, "lead", { leaderId: "TEST_u" });
    assert.equal(followStep(horse, { leaderPosition: { x: 10, z: 0 },
      heading: { x: 1, z: 0 }, leadDistanceM: 2, speedMps: 3,
      dtMs: 1000 }).reason, "not-following");
    leadEvent(horse, "follow");
    assert.equal(followStep(horse, { leaderPosition: { x: 10, z: 0 },
      heading: { x: 1, z: 0 }, dtMs: 1000 }).reason,
      "lead-distance-and-speed-required");
    const step = followStep(horse, { leaderPosition: { x: 10, z: 0 },
      heading: { x: 1, z: 0 }, leadDistanceM: 2, speedMps: 3, dtMs: 1000 });
    assert.deepEqual(step.target, { x: 8, z: 0 });
    assert.deepEqual(step.position, { x: 3, z: 0 });
    assert.equal(step.arrived, false);
    const bag = createContainer({ id: "TEST_bag", capacity: 4,
      rows: [{ item_id: "wood", quantity: 5 }] }).container;
    assert.equal(loadCargo(horse, bag, { itemId: "wood", quantity: 3 }).ok, true);
    assert.equal(unloadCargo(horse, bag, { itemId: "wood", quantity: 99 }).ok, false);
    assert.equal(unloadCargo(horse, bag, { itemId: "wood", quantity: 3 }).ok, true);
    assert.equal(bag.rows[0].quantity, 5);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldPackHorse, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.packHorse': false/);
  });
});
