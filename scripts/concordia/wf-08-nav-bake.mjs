
// WF-08 per-tile NavMesh bake — DRY-RUN ONLY. Prints the nav tile
// graph derived from real server height samples; refuses to bake.
// Editor NavMesh bake is proof-blocked-editor; no navmesh produced.
import { buildNavTileGraph } from "../../server/lib/concordia-nav-tiles.js";
import { sampleRenderedHeight } from "../../server/lib/world-terrain.js";
if (process.argv.includes("--execute")) {
  console.error("REFUSED: NavMesh bake is proof-blocked-editor; dry-run only.");
  process.exit(2);
}
const g = buildNavTileGraph({ heightAt: sampleRenderedHeight });
console.log(JSON.stringify({ counts: g.counts, baked: g.baked,
  claim: g.claim, tiles: g.tiles.map((t) => ({ id: t.id,
    walkable: t.walkable,
    walkableFraction: Number(t.walkableFraction.toFixed(3)) })) }, null, 2));
