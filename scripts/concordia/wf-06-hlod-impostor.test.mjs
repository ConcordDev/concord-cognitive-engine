import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildHlodCatalog, hlodBakePlan, hlodTier }
  from "../../server/lib/concordia-hlod-impostor.js";
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
const rows = manifest.rows.filter((r) =>
  ["hubkit", "models/organic", "freepacks/nature"].includes(r.family));
describe("WF-06 HLOD + impostor bake (headless)", () => {
  it("catalog over real rows reconciles; blocked excluded; impostor rule scoped", () => {
    const out = buildHlodCatalog(rows);
    assert.equal(out.counts.reconciles, true);
    assert.equal(out.counts.rows, rows.length);
    assert.ok(out.counts.impostorCandidates > 0);
    for (const c of out.catalog) {
      assert.notEqual(c.license_class, "blocked_pending");
      if (c.impostorCandidate)
        assert.ok(["freepacks/nature", "models/organic"].includes(c.family));
      assert.match(c.claim, /not a baked/);
    }
    const plan = hlodBakePlan(out, { land: "sovereign-ruins" });
    assert.equal(plan.dryRun, true);
    assert.ok(plan.jobs.every((j) => j.executes === false));
    assert.equal(plan.jobs.reduce((n, j) => n + j.assets, 0),
      out.counts.catalogued);
  });
  it("tier basis honest: lod_tier verbatim, byte bands labelled estimate, blocked TEST excluded", () => {
    assert.deepEqual(hlodTier({ lod_tier: "lods", bytes: 10 }),
      { tier: "lods", basis: "manifest lod_tier" });
    assert.match(hlodTier({ bytes: 10 }).basis, /tuning-pending/);
    const out = buildHlodCatalog([{ path: "x/TEST_tree.glb",
      family: "freepacks/nature", license_class: "blocked_pending",
      bytes: 10 }]);
    assert.equal(out.counts.catalogued, 0);
    assert.equal(out.counts.excludedBlocked, 1);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldHlodImpostor, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.hlodImpostor': false/);
  });
});
