
// AN-05 animation coverage matrix in CI. Generated from the B3
// interact clip mapping (interact-clip-map.mjs) verified against
// the real Mixamo manifest. Counts must reconcile
// (total = mapped + missing + broken); missing verbs are named
// gaps (honest, do not fail CI); broken mappings (clip claimed but
// absent from manifest) fail --check. Regenerate the doc with
// `node scripts/concordia/anim-coverage-matrix.mjs --write`.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { INTERACT_CLIPS, coverage } from "./interact-clip-map.mjs";
export function buildMatrix(manifestNames) {
  const cov = coverage(manifestNames);
  return {
    source: "scripts/concordia/interact-clip-map.mjs x docs/concordia/mixamo-clips-manifest.json",
    manifestClips: manifestNames.length,
    total: cov.total, mapped: cov.mapped, missing: cov.missing,
    broken: cov.broken, coverageRatio: cov.coverageRatio,
    rows: INTERACT_CLIPS.map((r) => ({
      verb: r.verb, clip: r.clip,
      status: r.clip == null ? "missing"
        : manifestNames.includes(r.clip) ? "mapped" : "broken",
      note: r.note,
    })),
  };
}
export function checkMatrix(matrix) {
  const reconciles = matrix.total ===
    matrix.mapped.length + matrix.missing.length + matrix.broken.length;
  return { ok: reconciles && matrix.broken.length === 0,
           reconciles, broken: matrix.broken };
}
export function renderMatrix(matrix) {
  const lines = [
    "# Animation coverage matrix (AN-05, generated)",
    "",
    `Source: ${matrix.source} (${matrix.manifestClips} manifest clips).`,
    `Coverage: ${matrix.mapped.length}/${matrix.total} mapped, ` +
      `${matrix.missing.length} missing (named gaps), ${matrix.broken.length} broken.`,
    "Missing = no clip in manifest, never substituted. Broken fails CI.",
    "",
    "| Verb | Clip | Status | Note |",
    "|---|---|---|---|",
  ];
  for (const r of matrix.rows)
    lines.push(`| ${r.verb} | ${r.clip ?? "—"} | ${r.status} | ${r.note ?? ""} |`);
  return lines.join("\n") + "\n";
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const names = JSON.parse(fs.readFileSync(
    path.join(ROOT, "docs/concordia/mixamo-clips-manifest.json"), "utf8"))
    .rows.map((r) => r.name.replace(/\.fbx$/i, ""));
  const matrix = buildMatrix(names);
  if (process.argv.includes("--write")) {
    fs.writeFileSync(path.join(ROOT, "docs/concordia/ANIM_COVERAGE_MATRIX.md"),
      renderMatrix(matrix));
    console.log(`wrote matrix: ${matrix.mapped.length}/${matrix.total} mapped, ` +
      `${matrix.missing.length} missing, ${matrix.broken.length} broken`);
  } else if (process.argv.includes("--check")) {
    const check = checkMatrix(matrix);
    console.log(`coverage ${matrix.mapped.length}/${matrix.total}, ` +
      `missing: ${matrix.missing.join(", ") || "none"}, broken: ${matrix.broken.join(", ") || "none"}`);
    if (!check.ok) { console.error("AN-05 check FAILED"); process.exit(1); }
  } else {
    console.log(renderMatrix(matrix));
  }
}
