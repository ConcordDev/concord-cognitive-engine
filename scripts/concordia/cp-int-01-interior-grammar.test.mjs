import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { generateInterior, validateInterior }
  from "../../server/lib/concordia-interior-grammar.js";
import { ROOM_TEMPLATES } from "../../server/lib/building-interiors.js";
describe("CP-INT-01 interior room grammar", () => {
  it("deterministic seeded layout over real templates validates", () => {
    const kinds = ["tavern", "bedroom", "forge", "storage", "library",
      "bedroom"];
    const a = generateInterior({ seed: 7, roomKinds: kinds });
    const b = generateInterior({ seed: 7, roomKinds: kinds });
    assert.equal(a.ok, true);
    assert.deepEqual(a.layout, b.layout); // same seed, same layout
    assert.equal(a.validation.valid, true);
    assert.equal(a.validation.counts.rooms, 6);
    assert.equal(a.validation.counts.doors, 5);
    assert.match(a.layout.label, /not-placed-scene/);
    for (const r of a.layout.rooms)
      assert.equal(r.width, ROOM_TEMPLATES[r.kind].width);
    console.log("CP-INT-01 templates", Object.keys(ROOM_TEMPLATES).length,
      "capacity", a.validation.counts.totalCapacity,
      "rooms", a.layout.rooms.map((r) => `${r.kind}@${r.x},${r.y}`).join(" "));
  });
  it("unknown kind refused; validator catches overlap/disconnect", () => {
    assert.equal(generateInterior({ seed: 1,
      roomKinds: ["dragon-hoard"] }).reason, "unknown-room-kind");
    assert.equal(generateInterior({ seed: 1, roomKinds: [] }).honestEmpty,
      true);
    const bad = validateInterior({ rooms: [
      { roomId: "room-0", kind: "bedroom", x: 0, y: 0, width: 5,
        depth: 5, capacity: 2, furniture: ["bed", "spaceship"] },
      { roomId: "room-1", kind: "bedroom", x: 2, y: 2, width: 5,
        depth: 5, capacity: 2, furniture: [] }], doors: [] });
    assert.equal(bad.valid, false);
    assert.ok(bad.problems.some((p) => p.includes("overlaps")));
    assert.ok(bad.problems.some((p) => p.includes("spaceship")));
    assert.ok(bad.problems.some((p) => p.includes("disconnected")));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentInteriorGrammar, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.interiorGrammar': false/);
  });
});
