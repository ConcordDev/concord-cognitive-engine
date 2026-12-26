import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveWildernessPois }
  from "../../server/lib/concordia-wilderness-pois.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const ruins = JSON.parse(read(`${RES}/sovereign-ruins/settlements.json`));
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
const hubkit = manifest.rows.filter((r) => r.family === "hubkit");
describe("CP-W26 wilderness POIs (a)", () => {
  it("derives from real Ruins specs; undiscovered redacted; deterministic", () => {
    const out = deriveWildernessPois(ruins.settlements,
      { assetRows: hubkit });
    assert.ok(out.counts.districtAnchors > 0);
    assert.ok(out.counts.roadMidpointCandidates > 0);
    assert.equal(out.counts.total, out.counts.districtAnchors
      + out.counts.roadMidpointCandidates);
    assert.equal(out.counts.discovered, 0);
    for (const p of out.pois) {
      assert.equal(p.discovered, false);
      assert.equal(p.name, undefined); assert.equal(p.x, undefined);
    }
    assert.match(out.gaps[0], /no authored wilderness POI table/);
    assert.deepEqual(deriveWildernessPois(ruins.settlements,
      { assetRows: hubkit }), out);
  });
  it("discovered POI reveals authored anchor + licence-safe asset; blocked never assigned", () => {
    const first = deriveWildernessPois(ruins.settlements).pois[0];
    const out = deriveWildernessPois(ruins.settlements,
      { discoveredIds: [first.poiId], assetRows: [
        { path: "HubKit/TEST_rock.glb", license_class: "blocked_pending" },
        ...hubkit] });
    const shown = out.pois.find((p) => p.poiId === first.poiId);
    assert.equal(shown.discovered, true);
    assert.ok(Number.isFinite(shown.x));
    if (shown.dressingAsset)
      assert.notEqual(shown.dressingAsset.license_class, "blocked_pending");
    const mid = deriveWildernessPois(ruins.settlements,
      { discoveredIds: deriveWildernessPois(ruins.settlements).pois
          .map((p) => p.poiId) }).pois
      .find((p) => p.kind === "road-midpoint-candidate");
    assert.equal(mid.name, null);
    assert.match(mid.provenance, /unverified candidate/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentWildernessPois, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.wildernessPois': false/);
  });
});
