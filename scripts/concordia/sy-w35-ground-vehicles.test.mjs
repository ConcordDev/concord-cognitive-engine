import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { groundVehicleState, validateVehicleMove }
  from "../../server/lib/concordia-ground-vehicles.js";
import { vehicleMeshManifest }
  from "../../server/lib/concordia-vehicle-mesh-pipeline.js";
describe("SY-W35 ground vehicles", () => {
  it("real constants: cart capacity 4, canal fare recorded 5 charged 0", () => {
    const cart = groundVehicleState({ kind: "cart",
      occupants: ["a", "b", "c", "d", "e"] });
    assert.equal(cart.capacity, 4); assert.equal(cart.overCapacity, true);
    const taxi = groundVehicleState({ kind: "canal_taxi" });
    assert.equal(taxi.capacity, 8);
    assert.equal(taxi.fareCcRecorded, 5); assert.equal(taxi.fareChargedCc, 0);
    assert.equal(taxi.ccMoved, 0);
    assert.equal(groundVehicleState({ kind: "rocket" }).ok, false);
    assert.match(taxi.editor, /SY-W32/);
  });
  it("mesh honest-missing with empty SY-06 manifest; present only when usable", () => {
    const empty = groundVehicleState({ kind: "cart",
      meshManifest: vehicleMeshManifest({}) });
    assert.equal(empty.mesh, null); assert.equal(empty.meshMissing, true);
    const withMesh = groundVehicleState({ kind: "cart",
      meshManifest: vehicleMeshManifest({ meshRows: [
        { kind: "cart", meshId: "TEST-cart", meta: { generator: "trellis" } } ] }) });
    assert.equal(withMesh.mesh, "TEST-cart");
    assert.equal(withMesh.meshMissing, false);
  });
  it("driving bound: 50m ok, over-delta refused not clamped", () => {
    assert.equal(validateVehicleMove({ from: { x: 0, y: 0, z: 0 },
      to: { x: 30, y: 40, z: 0 } }).ok, true);
    const over = validateVehicleMove({ from: { x: 0, y: 0, z: 0 },
      to: { x: 100, y: 0, z: 0 } });
    assert.equal(over.ok, false); assert.equal(over.maxDeltaM, 50);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ VehicleGroundVehicles, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.vehicle\.groundVehicles': false/);
  });
});
