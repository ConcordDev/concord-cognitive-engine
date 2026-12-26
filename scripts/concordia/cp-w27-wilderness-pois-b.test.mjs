import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { wildernessPoisByLand }
  from "../../server/lib/concordia-wilderness-pois-b.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const LANDS = ['concord-link-frontier', 'crime', 'cyber', 'fantasy', 'lattice-crucible', 'sere', 'sovereign-ruins', 'superhero', 'tunya'];

const docs = LANDS.map((l) =>
  JSON.parse(read(`${RES}/${l}/settlements.json`)));
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
const hubkit = manifest.rows.filter((r) => r.family === "hubkit");
describe("CP-W27 wilderness POIs (b)", () => {
  it("all 9 lands derive; authored vs derived-unverified split reconciles", () => {
    const out = wildernessPoisByLand(docs, { assetRows: hubkit });
    assert.equal(out.counts.lands, 9);
    assert.equal(out.counts.reconciles, true);
    assert.ok(out.counts.authoredAnchors > 0);
    assert.ok(out.counts.derivedUnverified > 0);
    assert.equal(out.counts.discovered, 0);
    for (const l of out.perLand) {
      assert.equal(l.counts.total,
        l.authoredAnchors + l.derivedUnverified, l.land);
      assert.equal(l.honestEmpty, false, l.land);
      for (const p of l.pois) { // undiscovered redacted everywhere
        assert.equal(p.discovered, false);
        assert.equal(p.name, undefined); assert.equal(p.x, undefined);
      }
    }
    assert.match(out.gaps[0], /no authored wilderness POI table/);
    assert.deepEqual(wildernessPoisByLand(docs, { assetRows: hubkit }), out);
  });
  it("discovered midpoint stays name-null derived-unverified; anchor reveals real coords", () => {
    const all = wildernessPoisByLand(docs);
    const ids = all.perLand.flatMap((l) => l.pois.map((p) => p.poiId));
    const shown = wildernessPoisByLand(docs,
      { discoveredIds: ids, assetRows: [
        { path: "HubKit/TEST_rock.glb", license_class: "blocked_pending" },
        ...hubkit] });
    const pois = shown.perLand.flatMap((l) => l.pois);
    const mid = pois.find((p) => p.kind === "road-midpoint-candidate");
    assert.equal(mid.name, null);
    assert.match(mid.provenance, /unverified candidate/);
    const anchor = pois.find((p) => p.kind === "district-anchor");
    assert.ok(anchor.name && Number.isFinite(anchor.x));
    assert.match(anchor.provenance, /authored CP-01/);
    for (const p of pois) if (p.dressingAsset)
      assert.notEqual(p.dressingAsset.license_class, "blocked_pending");
    assert.deepEqual(wildernessPoisByLand([]).counts,
      { lands: 0, total: 0, authoredAnchors: 0, derivedUnverified: 0,
        discovered: 0, reconciles: true });
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentWildernessPoisB, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.wildernessPoisB': false/);
  });
});
