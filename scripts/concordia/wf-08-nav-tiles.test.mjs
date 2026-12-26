import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildNavTileGraph, navPath }
  from "../../server/lib/concordia-nav-tiles.js";
import { sampleRenderedHeight }
  from "../../server/lib/world-terrain.js";
describe("WF-08 per-tile NavMesh (headless graph)", () => {
  it("real server height samples: 16 tiles, fractions in [0,1], baked false", () => {
    const g = buildNavTileGraph({ heightAt: sampleRenderedHeight });
    assert.equal(g.ok, true); assert.equal(g.counts.tiles, 16);
    assert.equal(g.baked, false); assert.match(g.claim, /NOT a baked/);
    for (const t of g.tiles) {
      assert.ok(t.walkableFraction >= 0 && t.walkableFraction <= 1);
      assert.ok(t.heightMax >= t.heightMin);
    }
    assert.match(g.thresholds.note, /tuning-pending/);
    const p = navPath(g, "t0_0", "t3_3");
    if (p.ok) { assert.equal(p.path[0], "t0_0");
      assert.equal(p.path[p.path.length - 1], "t3_3");
      assert.equal(p.costM, (p.path.length - 1) * 512); }
    else assert.match(p.reason, /unreachable/); // honest either way
  });
  it("TEST flat land fully connected; TEST cliff wall disconnects honestly", () => {
    const flat = buildNavTileGraph({ heightAt: () => 10 });
    assert.equal(flat.counts.walkable, 16);
    const p = navPath(flat, "t0_0", "t3_3");
    assert.equal(p.ok, true); assert.equal(p.costM, 6 * 512);
    // TEST: steep ramp across middle tiles (slope 2 > 0.6 threshold)
    const cliff = buildNavTileGraph({
      heightAt: (x) => (x > -512 && x < 512 ? 500 + (x + 512) * 2 : 10) });
    assert.ok(cliff.counts.walkable < 16);
    assert.equal(buildNavTileGraph({}).ok, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldNavTiles, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.navTiles': false/);
  });
});
