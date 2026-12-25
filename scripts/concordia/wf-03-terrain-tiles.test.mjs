// WF-03 pin: tile math (2x2km=16x512m tiles, edge clip, outside=null),
// baked heights match the height source at grid points exactly and
// within plan tolerance 0.1 m between (TEST height fn + real server
// sampleRenderedHeight), shared edges seam-free, streaming selection
// nearest-first, legacy ContinentStream untouched, flag default off.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { tileGrid, tileAt, bakeTileHeights, sampleBaked, selectTiles, lodStride, TILE_SIZE_M }
  from "./terrain-tiles.mjs";
import { sampleRenderedHeight } from "../../server/lib/world-terrain.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
describe("WF-03 terrain tile pipeline (headless)", () => {
  it("2x2 km land -> 16 tiles of 512 m, edge tiles clipped", () => {
    const g = tileGrid(2000);
    assert.equal(TILE_SIZE_M, 512);
    assert.equal(g.perSide, 4); assert.equal(g.tiles.length, 16);
    assert.equal(tileAt(g, -999, -999).id, "t0_0");
    assert.equal(tileAt(g, 999, 999).id, "t3_3");
    assert.equal(tileAt(g, 999, 999).maxX, 1000);
    assert.equal(tileAt(g, 1000, 0), null);
    assert.equal(tileAt(g, 0, -1001), null);
    assert.equal(tileGrid(4000).tiles.length, 64); // Phase B 4x4 km
  });
  it("baked heights match TEST source; shared edge seam-free", () => {
    const heightAt = (x, z) => 10 + 0.01 * x + 0.02 * z + Math.sin(x / 90) * Math.cos(z / 70); // TEST
    const g = tileGrid(2000);
    const a = tileAt(g, -600, -600), b = g.tiles.find((t) => t.tx === a.tx + 1 && t.tz === a.tz);
    const ba = bakeTileHeights(a, heightAt), bb = bakeTileHeights(b, heightAt);
    const n = ba.samplesPerSide;
    for (let iz = 0; iz < n; iz++) // a's east edge == b's west edge, exact
      assert.equal(ba.heights[iz * n + (n - 1)], bb.heights[iz * n]);
    for (let x = a.minX; x <= a.maxX; x += 31.7)
      for (let z = a.minZ; z <= a.maxZ; z += 29.3)
        assert.ok(Math.abs(sampleBaked(a, ba, x, z) - heightAt(x, z)) <= 0.1, `${x},${z}`);
  });
  it("baked heights match the real server sample within 0.1 m", () => {
    const g = tileGrid(2000);
    const tile = tileAt(g, 0, 0);
    const baked = bakeTileHeights(tile, (x, z) => sampleRenderedHeight(x, z));
    let worst = 0;
    for (let x = tile.minX; x <= tile.maxX; x += 23.1)
      for (let z = tile.minZ; z <= tile.maxZ; z += 19.7)
        worst = Math.max(worst, Math.abs(sampleBaked(tile, baked, x, z) - sampleRenderedHeight(x, z)));
    assert.ok(worst <= 0.1, `worst deviation ${worst} m`);
  });
  it("streaming selection nearest-first with layers; LOD strides", () => {
    const g = tileGrid(2000);
    const sel = selectTiles(g, 0, 0, 600, (d) => (d <= 60 ? 3 : d <= 250 ? 2 : d <= 1000 ? 1 : 0));
    assert.ok(sel.length > 0 && sel.length < 16);
    for (let i = 1; i < sel.length; i++) assert.ok(sel[i].distanceM >= sel[i - 1].distanceM);
    assert.ok(sel.every((s) => s.distanceM <= 600 && s.layer != null));
    assert.deepEqual([3, 2, 1, 0].map(lodStride), [1, 2, 4, 8]);
  });
  it("legacy ring untouched; cf.world.cells default off both sides", () => {
    const cs = fs.readFileSync(path.join(ROOT,
      "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/ContinentStream.cs"), "utf8");
    assert.match(cs, /ChunkRadiusM = 52f/);
    assert.match(fs.readFileSync(path.join(ROOT,
      "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Aura/ConcordiaFlags.cs"), "utf8"),
      /\{ WorldCells, false \}/);
    assert.match(fs.readFileSync(path.join(ROOT, "server/lib/unity-bridge.js"), "utf8"),
      /'cf\.world\.cells': false/);
  });
});
