// PF-02 pin: QualityProfiles.cs carries plan §9 values verbatim
// (60/250/1000, 100/400/1500, 200/800/3000, 300/1200/horizon),
// estimates labelled, Ultra budgets unset not invented, flag default
// OFF both sides. C# compile/EditMode proof-blocked-runner.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("PF-02 quality profiles", () => {
  const src = read(path.join(U, "Scripts/Aura/QualityProfiles.cs"));
  it("plan §9 radii for all four profiles", () => {
    for (const frag of ['Make(QualityProfileId.Web2, "Q-Web2", 1000f, 250f, 60f',
      'Make(QualityProfileId.WebGpu, "Q-WebGPU", 1500f, 400f, 100f',
      'Make(QualityProfileId.Desktop, "Q-Desktop", 3000f, 800f, 200f',
      'Make(QualityProfileId.DesktopUltra, "Q-Desktop-Ultra", Horizon, 1200f, 300f'])
      assert.ok(src.includes(frag), frag);
    // radii strictly increase L3<L2<L1 (except horizon) per plan table
    for (const [l1, l2, l3] of [[1000, 250, 60], [1500, 400, 100], [3000, 800, 200]])
      assert.ok(l3 < l2 && l2 < l1);
  });
  it("estimates labelled, Ultra unset, L4 derived-proposal named", () => {
    assert.match(src, /EstimatesPendingMeasurement = true/);
    assert.match(src, /derived-proposal, PF-01 to confirm/);
    assert.match(src, /never\s*\n?\s*\/\/ invented|not\s+invented|UNSET/);
  });
  it("cf.quality.profiles default OFF both sides, flag-off = null", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QualityProfiles, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.quality\.profiles': false/);
    assert.match(src, /if \(!ConcordiaFlags\.On\(ConcordiaFlags\.QualityProfiles\)\) return null;/);
  });
});
