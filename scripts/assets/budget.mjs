// PF-07 CI asset budget gate (supersedes manual P-11). Fails on:
//   - web textures over 2k: explicit width/height > 2048 when the
//     manifest carries dimensions, or a _4k/_8k/_16k size token in the
//     path (the manifest carries no dimensions today — rows without
//     either signal are counted as dimension-unknown and REPORTED,
//     never claimed as checked);
//   - uncompressed audio (.wav/.aif/.aiff/.flac) in the catalog;
//   - main catalog growth > 10% total bytes vs the committed baseline
//     (docs/concordia/ASSET_BUDGET_BASELINE.json, generated from the
//     real manifest; regenerate deliberately with --write-baseline).
// Exit 1 on any violation, 0 otherwise. Wired into unity-ci.yml
// headless pins step.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_WEB_TEXTURE_PX = 2048;
export const MAX_GROWTH_RATIO = 0.10;
const TEXTURE_RE = /\.(png|jpe?g|tga|exr|webp)$/i;
const UNCOMPRESSED_AUDIO_RE = /\.(wav|aif|aiff|flac)$/i;
const OVERSIZE_TOKEN_RE = /[_-](4k|8k|16k)(?=[._-]|$)/i;

export function checkBudget(rows, baseline) {
  const violations = [];
  let dimensionUnknown = 0, textures = 0;
  for (const row of rows) {
    if (TEXTURE_RE.test(row.path)) {
      textures++;
      if (typeof row.width === "number" || typeof row.height === "number") {
        if ((row.width || 0) > MAX_WEB_TEXTURE_PX || (row.height || 0) > MAX_WEB_TEXTURE_PX)
          violations.push(`texture over 2k for web: ${row.path} (${row.width}x${row.height})`);
      } else if (OVERSIZE_TOKEN_RE.test(row.path)) {
        violations.push(`texture over 2k for web (size token): ${row.path}`);
      } else dimensionUnknown++;
    }
    if (UNCOMPRESSED_AUDIO_RE.test(row.path))
      violations.push(`uncompressed audio: ${row.path}`);
  }
  const totalBytes = rows.reduce((n, r) => n + (r.bytes || 0), 0);
  let growth = null;
  if (baseline?.totalBytes > 0) {
    growth = (totalBytes - baseline.totalBytes) / baseline.totalBytes;
    if (growth > MAX_GROWTH_RATIO)
      violations.push(`catalog growth ${(growth * 100).toFixed(1)}% > 10% vs baseline (${baseline.totalBytes} -> ${totalBytes} bytes)`);
  }
  return { ok: violations.length === 0, violations, textures, dimensionUnknown,
    totalBytes, rows: rows.length, growth };
}

export function makeBaseline(rows) {
  return { kind: "concordia-asset-budget-baseline/v1",
    generatedFrom: "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json",
    rows: rows.length,
    totalBytes: rows.reduce((n, r) => n + (r.bytes || 0), 0),
    maxGrowthRatio: MAX_GROWTH_RATIO, maxWebTexturePx: MAX_WEB_TEXTURE_PX };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root,
    "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
  const baselinePath = path.join(root, "docs/concordia/ASSET_BUDGET_BASELINE.json");
  if (process.argv.includes("--write-baseline")) {
    fs.writeFileSync(baselinePath, JSON.stringify(makeBaseline(manifest.rows), null, 2) + "\n");
    console.log("baseline written", makeBaseline(manifest.rows));
    process.exit(0);
  }
  const baseline = fs.existsSync(baselinePath)
    ? JSON.parse(fs.readFileSync(baselinePath, "utf8")) : null;
  const r = checkBudget(manifest.rows, baseline);
  console.log(`budget: ${r.rows} rows, ${r.totalBytes} bytes, ${r.textures} textures (${r.dimensionUnknown} dimension-unknown, reported not checked), growth ${r.growth == null ? "no baseline" : (r.growth * 100).toFixed(2) + "%"}`);
  for (const v of r.violations) console.error(`FAIL ${v}`);
  console.log(r.ok ? "BUDGET OK" : `BUDGET FAIL ${r.violations.length} violation(s)`);
  process.exit(r.ok ? 0 : 1);
}
