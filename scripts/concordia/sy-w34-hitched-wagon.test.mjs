import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createWagon, hitchEvent, wagonStep, wagonCargo, wagonRoute }
  from "../../server/lib/concordia-hitched-wagon.js";
import { createContainer } from "../../server/lib/concordia-containers.js";
const spec = (id, x, z, roads = []) => ({ countryId: id,
  capital: { name: id, x, z },
  neighbourRoads: roads.map((to) => ({ to, source: "disputed_border" })) });
describe("SY-W34 hitched wagon", () => {
  it("hitch requires led horse; position/heading derivation", () => {
    const { wagon } = createWagon({ id: "TEST_w",
      position: { x: 0, z: 0 }, cargoCapacity: 4 });
    assert.equal(hitchEvent(wagon, "hitch",
      { horse: { id: "TEST_h", status: "idle" } }).reason, "horse-not-led");
    assert.equal(hitchEvent(wagon, "hitch",
      { horse: { id: "TEST_h", status: "following" } }).status, "hitched");
    assert.equal(wagonStep(wagon, { horseFrom: { x: 5, z: 0 },
      horseTo: { x: 5, z: 0 }, hitchLengthM: 3 }).reason, "no-heading-yet");
    const step = wagonStep(wagon, { horseFrom: { x: 5, z: 0 },
      horseTo: { x: 8, z: 0 }, hitchLengthM: 3 });
    assert.deepEqual(step.position, { x: 5, z: 0 });
    assert.deepEqual(step.heading, { x: 1, z: 0 });
    const still = wagonStep(wagon, { horseFrom: { x: 8, z: 0 },
      horseTo: { x: 8, z: 0 }, hitchLengthM: 3 });
    assert.match(still.headingBasis, /last heading kept/);
    assert.equal(wagonStep(wagon, { horseFrom: { x: 8, z: 0 },
      horseTo: { x: 9, z: 0 } }).reason, "hitch-length-required");
    const bag = createContainer({ id: "TEST_bag", capacity: 4,
      rows: [{ item_id: "wood", quantity: 2 }] }).container;
    assert.equal(wagonCargo(wagon, bag, { itemId: "wood" }).ok, true);
    assert.equal(hitchEvent(wagon, "unhitch").status, "unhitched");
  });
  it("route over declared roads; disconnected honest (real Ruins specs)", () => {
    const specs = JSON.parse(read(
      "apps/concordia-living-world/unity-client/Assets/Concordia/" +
      "Resources/Concordia/World/sovereign-ruins/settlements.json")).settlements;
    const ids = specs.map((s) => s.countryId);
    let unreachable = null, reachable = null;
    for (const a of ids) for (const b of ids) {
      if (a >= b) continue;
      const r = wagonRoute(specs, a, b);
      if (!r.ok && !unreachable) unreachable = r;
      if (r.ok && !reachable) reachable = r;
    }
    assert.ok(unreachable, "B11: Ruins declared roads are disconnected");
    assert.match(unreachable.note, /no road invented/);
    assert.ok(unreachable.unreachablePairCount > 0);
    const t = wagonRoute([spec("TEST_a", 0, 0, ["TEST_b"]),
      spec("TEST_b", 3, 4)], "TEST_a", "TEST_b",
      { speedUnitsPerHour: 5 });
    assert.equal(t.ok, true); assert.equal(t.distanceUnits, 5);
    assert.equal(t.travelEstimate.hours, 1);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldHitchedWagon, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.hitchedWagon': false/);
  });
});
