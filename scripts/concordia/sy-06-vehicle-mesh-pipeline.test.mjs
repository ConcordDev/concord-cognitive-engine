import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { vehicleMeshManifest, VEHICLE_KINDS }
  from "../../server/lib/concordia-vehicle-mesh-pipeline.js";
describe("SY-06 vehicle mesh pipeline", () => {
  it("kinds from real code; no rows = every mesh missing-named, nothing generated", () => {
    assert.deepEqual([...VEHICLE_KINDS].sort(),
      ["boat", "canal_taxi", "car", "cart", "glider"]);
    const out = vehicleMeshManifest({});
    assert.equal(out.counts.missing, 5);
    assert.equal(out.generated, 0); assert.equal(out.externalCalls, 0);
    assert.ok(out.stages.filter((s) => s.held).length === 2);
  });
  it("supplied rows classified: flux/trellis tradeable, meshy blocked not usable", () => {
    const out = vehicleMeshManifest({ meshRows: [
      { kind: "car", meshId: "TEST-car", meta: { generator: "flux trellis" } },
      { kind: "boat", meshId: "TEST-boat", meta: { source: "meshy" } } ] });
    const by = Object.fromEntries(out.rows.map((r) => [r.kind, r]));
    assert.equal(by.car.usable, true);
    assert.equal(by.boat.usable, false);
    assert.equal(by.boat.licenseClass, "blocked_pending");
    assert.equal(out.counts.missing, 3);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ VehicleMeshPipeline, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.vehicle\.meshPipeline': false/);
  });
});
