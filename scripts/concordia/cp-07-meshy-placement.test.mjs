import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildMeshyPlacementTable, MESHY_RECONCILE }
  from "../../server/lib/concordia-meshy-placement.js";
describe("CP-07 Meshy placement tables", () => {
  it("reconcile doc carries 33 assets / 66 files / blocked_pending", () => {
    const doc = read("docs/concordia/ASSET_RECONCILE.md");
    assert.match(doc, /66 \.glb/);
    assert.match(doc, /28 fauna \+ 5 bosses/);
    assert.match(doc, /Meshy blocked_pending until Q8/);
    assert.equal(MESHY_RECONCILE.assets * 2, MESHY_RECONCILE.files);
    assert.equal(MESHY_RECONCILE.fauna + MESHY_RECONCILE.bosses, 33);
  });
  it("TEST rows: all blocked, none placed, none tradeable", () => {
    const rows = Array.from({ length: 33 }, (_, i) => ({
      id: "TEST-meshy-" + i, kind: i < 28 ? "fauna" : "boss",
      sourceFile: `TEST-${i}.glb`, lodsFile: `TEST-${i}_lods.glb` }));
    const r = buildMeshyPlacementTable(rows);
    assert.equal(r.counts.assets, 33);
    assert.equal(r.counts.filesExpected, 66);
    assert.equal(r.counts.placed, 0);
    assert.equal(r.counts.tradeable, 0);
    assert.equal(r.reconciles, true);
    assert.ok(r.table.every((x) => x.licence === "blocked_pending"
      && x.placement === null && x.tradeable === false));
    assert.equal(buildMeshyPlacementTable([]).honestEmpty, true);
    console.log("CP-07 counts", JSON.stringify(r.counts));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentMeshyPlacement, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.meshyPlacement': false/);
  });
});
