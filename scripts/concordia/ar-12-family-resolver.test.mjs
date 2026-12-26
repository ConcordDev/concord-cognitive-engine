import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { resolveFamily, resolveByPath, resolutionCensus }
  from "../../server/lib/concordia-family-resolver.js";
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
describe("AR-12 one family resolver", () => {
  it("census over the real 25,823 rows reconciles; blocked refused", () => {
    const c = resolutionCensus(manifest.rows);
    assert.equal(c.total, 25823);
    assert.deepEqual(c.byLicence,
      { tradeable: 12155, in_game_only: 675, blocked_pending: 12993 });
    assert.equal(c.byReason.blocked_pending, 12993);
    assert.equal(c.resolved + c.refused, 25823);
    assert.equal(c.resolved, 12155 + 675);
  });
  it("hubkit/organic refine through CP-08/CP-06; licence preserved", () => {
    const hk = manifest.rows.find((r) => r.family === "hubkit"
      && r.path.includes("adjustable_wrench"));
    const r = resolveFamily(hk);
    assert.equal(r.family, "hubkit/tools");
    assert.equal(r.license_class, hk.license_class);
    const org = manifest.rows.find((r) => r.family === "models/organic"
      && r.path.includes("arch_"));
    assert.equal(resolveFamily(org).family, "models/organic/hero");
  });
  it("missing is honest missing — no fallback asset substituted", () => {
    const m = resolveByPath(manifest.rows, "no/such/asset.glb");
    assert.equal(m.ok, false); assert.equal(m.reason, "missing");
    assert.match(m.note, /no fallback/);
    assert.equal(resolveFamily(null).reason, "missing");
    const blocked = manifest.rows.find(
      (r) => r.license_class === "blocked_pending");
    assert.equal(resolveFamily(blocked).ok, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AssetsFamilyResolver, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.assets\.familyResolver': false/);
  });
});
