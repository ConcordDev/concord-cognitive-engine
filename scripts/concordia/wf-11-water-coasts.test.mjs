import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveWater, inSwimVolume }
  from "../../server/lib/concordia-water-coasts.js";
import { sampleRenderedHeight }
  from "../../server/lib/world-terrain.js";
describe("WF-11 water/rivers/coasts (headless)", () => {
  it("real height samples at labelled TEST level: counts reconcile, coast+flow derive", () => {
    // TEST water level 5m: estimate for derivation proof, not canon.
    const out = deriveWater({ heightAt: sampleRenderedHeight,
      waterLevelM: 5 });
    assert.equal(out.ok, true);
    assert.equal(out.counts.reconciles, true);
    assert.ok(out.counts.waterCells > 0, "river-low samples exist");
    assert.ok(out.counts.coastCells > 0);
    assert.ok(out.swimVolumes.length >= 1);
    for (const f of out.flow) assert.ok(f.toHeightM < f.fromHeightM);
    for (const c of out.coast) assert.ok(c.heightM >= 5);
    assert.match(out.waterLevelBasis, /estimate/);
    assert.equal(out.editorLook, "proof-blocked-editor");
    const v = out.swimVolumes[0];
    assert.equal(inSwimVolume(out.swimVolumes,
      (v.minX + v.maxX) / 2, v.surfaceY - 0.1, (v.minZ + v.maxZ) / 2), true);
    assert.equal(inSwimVolume(out.swimVolumes, 0, 500, 0), false);
  });
  it("no level / no samples = refused, nothing invented; TEST dry land honest empty", () => {
    assert.equal(deriveWater({ heightAt: sampleRenderedHeight }).ok, false);
    assert.equal(deriveWater({ waterLevelM: 5 }).ok, false);
    const dry = deriveWater({ heightAt: () => 100, waterLevelM: 5 });
    assert.equal(dry.counts.waterCells, 0);
    assert.deepEqual(dry.swimVolumes, []);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldWaterCoasts, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.waterCoasts': false/);
  });
});
