// AR-CX-01 CX prefab factory re-verify (headless half): map every CX
// concept plate (Generated/P0–P4/**/*.jpg) to its factory prefab
// (Generated/Prefabs/<same relative path>.prefab) by relative stem, list
// gaps both ways by name. Creating/filling a prefab is editor work
// (Ramaj seat) — this tool proves the map, it does not fake prefabs.
// Reads git's index (git ls-files) so it works in a sparse checkout
// where Generated/ binaries are not materialized.
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

const GEN = "apps/concordia-living-world/unity-client/Assets/Concordia/Generated";

export function buildMap(files) {
  const plates = files
    .filter((f) => f.startsWith(GEN + "/P") && /\.jpg$/i.test(f) && !f.includes("/_verify/"))
    .map((f) => f.slice(GEN.length + 1).replace(/\.jpg$/i, ""));
  const prefabs = files
    .filter((f) => f.startsWith(GEN + "/Prefabs/") && f.endsWith(".prefab"))
    .map((f) => f.slice((GEN + "/Prefabs/").length).replace(/\.prefab$/, ""));
  const prefabSet = new Set(prefabs), plateSet = new Set(plates);
  const mapped = plates.filter((p) => prefabSet.has(p)).sort();
  const plateGaps = plates.filter((p) => !prefabSet.has(p)).sort();
  const prefabOnly = prefabs.filter((p) => !plateSet.has(p)).sort();
  const byBand = {};
  for (const p of plates) {
    const band = p.split("/")[0];
    byBand[band] ??= { plates: 0, mapped: 0, gaps: [] };
    byBand[band].plates++;
    if (prefabSet.has(p)) byBand[band].mapped++; else byBand[band].gaps.push(p);
  }
  return { plates: plates.length, prefabs: prefabs.length, mapped: mapped.length,
    plateGaps, prefabOnly, byBand };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const files = execFileSync("git", ["ls-files", GEN], { cwd: root, encoding: "utf8" })
    .split("\n").filter(Boolean);
  const map = buildMap(files);
  const out = { kind: "concordia-cx-prefab-map/v1",
    note: "Plate->prefab map by relative stem. Gaps are editor-seat fill work; prefabOnly includes the 5 root factory prefabs (humanoids/weapons/mount) and grouped HUD prefabs.",
    ...map };
  fs.writeFileSync(path.join(root, "docs/concordia/CX_PREFAB_MAP.json"),
    JSON.stringify(out, null, 2) + "\n");
  console.log(`plates ${map.plates}, prefabs ${map.prefabs}, mapped ${map.mapped}, plate gaps ${map.plateGaps.length}, prefab-only ${map.prefabOnly.length}`);
  for (const [band, b] of Object.entries(map.byBand).sort())
    console.log(`${band}: ${b.mapped}/${b.plates} mapped${b.gaps.length ? " gaps: " + b.gaps.join(", ") : ""}`);
  console.log(`prefab-only: ${map.prefabOnly.join(", ")}`);
}
