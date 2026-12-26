
// WF-06 HLOD/impostor bake — DRY-RUN ONLY. Prints the bake plan
// derived from the real asset manifest; refuses to execute a bake.
// The actual Unity batchmode/editor bake is proof-blocked-editor
// (Ramaj's editor seat); no baked asset is produced or claimed here.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildHlodCatalog, hlodBakePlan }
  from "../../server/lib/concordia-hlod-impostor.js";
if (process.argv.includes("--execute")) {
  console.error("REFUSED: bake execution is proof-blocked-editor; dry-run only.");
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root,
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
const rows = manifest.rows.filter((r) =>
  ["hubkit", "models/organic", "freepacks/nature"].includes(r.family));
const catalog = buildHlodCatalog(rows);
console.log(JSON.stringify({ counts: catalog.counts, byTier: catalog.byTier,
  plan: hlodBakePlan(catalog, { land: process.argv[2] ?? null }) }, null, 2));
