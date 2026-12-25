import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { layoutBounds, project, unproject, deriveMarkers, minimapPoint }
  from "../../server/lib/concordia-world-map.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("AU-W31 world map + minimap markers", () => {
  it("bounds derive from 63 real positions; projection round-trips", () => {
    const b = layoutBounds(layout);
    assert.match(b.basis, /63 real layout positions/);
    assert.ok(b.maxZ >= 280 && b.minZ <= -300); // landing pads included
    for (const p of layout.buildings.slice(0, 5)) {
      const m = project(b, p.position.x, p.position.z);
      assert.ok(m.u >= 0 && m.u <= 1 && m.v >= 0 && m.v <= 1);
      const back = unproject(b, m.u, m.v);
      assert.ok(Math.abs(back.x - p.position.x) < 1e-9);
      assert.ok(Math.abs(back.z - p.position.z) < 1e-9);
    }
    // north (+z) projects up (smaller v)
    assert.ok(project(b, 0, b.maxZ).v < project(b, 0, b.minZ).v);
  });
  it("undiscovered gates get no marker; discovered without position get none either", () => {
    const markers = deriveMarkers({
      discoveredGates: [{ worldId: "tunya" }, { worldId: "crime" }],
      gatePositions: { tunya: { x: 10, z: 20 }, sere: { x: 1, z: 1 } },
      anchors: [{ anchorId: "anchor:service-market", position: { x: 0, z: 0 },
        occupant: { kind: "stall", occupantId: "merchant_01" } },
        { anchorId: "anchor:empty", position: { x: 5, z: 5 }, occupant: null }],
      questMarkers: [{ id: "q1", position: { x: 3, z: 4 } }] });
    assert.deepEqual(markers.map((m) => m.id),
      ["anchor:service-market", "gate:tunya", "q1"]);
    assert.ok(!JSON.stringify(markers).includes("sere"));
    assert.ok(!JSON.stringify(markers).includes("crime"));
  });
  it("minimap clamps to radius and bearing is compass-true", () => {
    const north = minimapPoint({ x: 0, z: 0 }, { x: 0, z: 500 }, 100);
    assert.equal(north.clamped, true); assert.equal(north.dz, 100);
    assert.equal(north.bearingDeg, 0);
    const east = minimapPoint({ x: 0, z: 0 }, { x: 50, z: 0 }, 100);
    assert.equal(east.clamped, false); assert.equal(east.bearingDeg, 90);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubWorldMap, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.worldMap': false/);
  });
});
