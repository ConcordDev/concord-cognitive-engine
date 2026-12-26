import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { lensDistrictRegistry, validatePortalTransition }
  from "../../server/lib/concordia-lens-districts.js";
import { LENS_PORTALS } from "../../server/lib/lens-portal-registry.js";
function registryLensIds() {
  const src = read("concord-frontend/lib/lens-registry.ts");
  return [...src.matchAll(/\bid:\s*['"]([a-z0-9-]+)['"]/g)].map((m) => m[1]);
}
describe("CI-11 lens districts", () => {
  it("all 20 substrate portals validate against real registry ids", () => {
    const ids = [...new Set(registryLensIds())];
    assert.ok(ids.length > 100, `registry ids ${ids.length}`);
    const reg = lensDistrictRegistry({ lensIds: ids });
    assert.equal(reg.counts.portalised + reg.counts.refused,
      LENS_PORTALS.length);
    assert.equal(reg.counts.registryLenses, ids.length);
    assert.equal(reg.counts.notConfigured,
      ids.length - reg.counts.portalised);
    assert.ok(Object.keys(reg.districts).length >= 2);
    console.log("CI-11 registry", ids.length, "portalised",
      reg.counts.portalised, "refused", reg.counts.refused,
      JSON.stringify(reg.refused));
  });
  it("unknown lens refused; skill gate enforced from portal row", () => {
    const reg = lensDistrictRegistry({ lensIds: ["studio", "code"],
      portals: [
        { lensId: "studio", district: "arts", requiredSkillLevel: 0 },
        { lensId: "code", district: "tech", requiredSkillLevel: 5 },
        { lensId: "not-a-lens", district: "x", requiredSkillLevel: 0 }] });
    assert.equal(reg.refused.length, 1);
    assert.equal(validatePortalTransition(reg,
      { lensId: "studio", skillLevel: 0 }).ok, true);
    assert.equal(validatePortalTransition(reg,
      { lensId: "code", skillLevel: 2 }).reason, "skill-level-too-low");
    assert.equal(validatePortalTransition(reg,
      { lensId: "code", skillLevel: 5 }).ok, true);
    assert.equal(validatePortalTransition(reg,
      { lensId: "not-a-lens", skillLevel: 99 }).reason,
      "lens-not-configured-no-portal");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyLensDistricts, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.lensDistricts': false/);
  });
});
