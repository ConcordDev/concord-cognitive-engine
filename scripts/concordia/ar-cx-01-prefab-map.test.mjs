// AR-CX-01 pin: 147 plates <-> 146 prefabs accounting closes
// (139 1:1 + 8 HUD plates grouped into 2 prefabs + 5 root factory).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMap } from "./cx-prefab-map.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GEN = "apps/concordia-living-world/unity-client/Assets/Concordia/Generated";
describe("AR-CX-01 CX prefab factory re-verify", () => {
  const files = execFileSync("git", ["ls-files", GEN], { cwd: ROOT, encoding: "utf8" })
    .split("\n").filter(Boolean);
  const map = buildMap(files);
  it("147 plates, 146 prefabs, 139 mapped 1:1", () => {
    assert.equal(map.plates, 147);
    assert.equal(map.prefabs, 146);
    assert.equal(map.mapped, 139);
    assert.equal(map.mapped + map.plateGaps.length, map.plates);
    assert.equal(map.mapped + map.prefabOnly.length, map.prefabs);
  });
  it("only gaps are the 8 P0 HUD plates; prefab-only is 2 HUD + 5 root factory", () => {
    assert.equal(map.plateGaps.length, 8);
    assert.ok(map.plateGaps.every((g) => g.startsWith("P0/HUD/")));
    assert.deepEqual(map.prefabOnly, ["CX_Humanoid_Female", "CX_Humanoid_Male",
      "CX_Mount_Horse", "CX_Weapon_Hatchet", "CX_Weapon_Longsword",
      "P0/HUD/Court", "P0/HUD/Steel"]);
    for (const band of ["P1", "P2", "P3", "P4"])
      assert.equal(map.byBand[band].mapped, map.byBand[band].plates, band);
  });
  it("committed map JSON matches recomputation", () => {
    const committed = JSON.parse(fs.readFileSync(
      path.join(ROOT, "docs/concordia/CX_PREFAB_MAP.json"), "utf8"));
    assert.equal(committed.plates, map.plates);
    assert.deepEqual(committed.plateGaps, map.plateGaps);
    assert.deepEqual(committed.prefabOnly, map.prefabOnly);
  });
});
