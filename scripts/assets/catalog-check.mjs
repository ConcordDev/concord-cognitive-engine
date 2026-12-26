// P0-07 — one-catalog enforcement for ASSET_MANIFEST.json, the catalog of
// record. Pure checker (no I/O) so pins run it on the real manifest and on
// violation fixtures. Rules:
//   * every row: unique path, sha256 hex, bytes >= 0, family + source named
//   * license_class on EVERY row, one of tradeable|in_game_only|blocked_pending
//   * lod_tier filled-or-honest-null: a non-empty string when the family has
//     LODs, null when it has none — never "" / "unknown" / invented tiers
// CLI: node scripts/assets/catalog-check.mjs [manifestPath] (exit 1 on error)
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const LICENSE_CLASSES = ["tradeable", "in_game_only", "blocked_pending"];

export function checkCatalog(manifest) {
  const errors = [];
  const counts = { rows: 0, byLicense: {}, lodFilled: 0, lodNull: 0 };
  if (!manifest || !Array.isArray(manifest.rows)) return { errors: ["manifest.rows missing"], counts };
  const seen = new Set();
  manifest.rows.forEach((r, i) => {
    const at = `rows[${i}] ${r?.path ?? "?"}`;
    if (!r || typeof r.path !== "string" || !r.path) { errors.push(`${at}: path missing`); return; }
    if (seen.has(r.path)) errors.push(`${at}: duplicate path`);
    seen.add(r.path);
    if (!/^[0-9a-f]{64}$/.test(r.sha256 || "")) errors.push(`${at}: sha256 not lowercase hex`);
    if (!(typeof r.bytes === "number" && r.bytes >= 0)) errors.push(`${at}: bytes invalid`);
    if (!r.family) errors.push(`${at}: family missing`);
    if (!r.source) errors.push(`${at}: source missing (provenance follows the data)`);
    if (!LICENSE_CLASSES.includes(r.license_class)) errors.push(`${at}: license_class ${JSON.stringify(r.license_class)} not in ${LICENSE_CLASSES.join("|")}`);
    else counts.byLicense[r.license_class] = (counts.byLicense[r.license_class] || 0) + 1;
    if (r.lod_tier === null || r.lod_tier === undefined) counts.lodNull++;
    else if (typeof r.lod_tier === "string" && r.lod_tier.trim() && r.lod_tier !== "unknown") counts.lodFilled++;
    else errors.push(`${at}: lod_tier must be a non-empty tier or honest null, got ${JSON.stringify(r.lod_tier)}`);
  });
  counts.rows = manifest.rows.length;
  return { errors, counts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const p = process.argv[2] ||
    "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json";
  const { errors, counts } = checkCatalog(JSON.parse(fs.readFileSync(p, "utf8")));
  if (errors.length) { console.error(`CATALOG FAIL ${errors.length} errors\n` + errors.slice(0, 20).join("\n")); process.exit(1); }
  console.log(`CATALOG OK rows=${counts.rows} license=${JSON.stringify(counts.byLicense)} lodFilled=${counts.lodFilled} lodNull=${counts.lodNull}`);
}
