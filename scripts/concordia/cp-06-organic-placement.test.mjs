import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildPlacementTable, validatePlacementTable, stemSeed }
  from "../../server/lib/concordia-organic-placement.js";
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
const organics = manifest.rows.filter((r) => r.family === "models/organic");
describe("CP-06 organic placement tables", () => {
  it("125 real organics reconcile with the census: 104 ruled + 21 reasoned", () => {
    assert.equal(organics.length, 125);
    const t = buildPlacementTable(organics);
    assert.deepEqual(t.counts, { total: 125, ruled: 104, reasoned: 21 });
    const census = read("docs/concordia/CP06-COVERAGE-CENSUS.md");
    assert.match(census, /Ruled \(at least one placement row\): 104/);
    assert.match(census, /Reasoned \(no row, stated reason\): 21/);
    const v = validatePlacementTable(t, organics);
    assert.equal(v.ok, true, v.errors.join("; "));
    // every reasoned row is a creature with the stated reason
    for (const r of t.reasoned) assert.match(r.reason, /creature/);
  });
  it("deterministic: same manifest, byte-identical table; licence carried", () => {
    const a = JSON.stringify(buildPlacementTable(organics));
    const b = JSON.stringify(buildPlacementTable([...organics].reverse()));
    assert.equal(a, b);
    assert.equal(stemSeed("flora_hub_rose"), stemSeed("flora_hub_rose"));
    for (const r of buildPlacementTable(organics).ruled) {
      assert.equal(r.license_class, "tradeable");
      assert.match(r.claim, /not a placed scene/);
    }
  });
  it("blocked_pending and unknown prefixes are reasoned, never ruled", () => {
    const t = buildPlacementTable([
      { path: "x/arch_hub_gate_lods.glb", license_class: "blocked_pending" },
      { path: "x/zzz_thing.glb", license_class: "tradeable" }]);
    assert.equal(t.ruled.length, 0);
    assert.match(t.reasoned[0].reason, /blocked_pending/);
    assert.match(t.reasoned[1].reason, /unknown organic prefix/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubOrganicPlacement, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.organicPlacement': false/);
  });
});
