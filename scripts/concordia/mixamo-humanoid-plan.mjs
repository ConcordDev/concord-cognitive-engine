// AN-01 Mixamo 110 -> Humanoid: the conversion plan derived from the B2
// metadata manifest (docs/concordia/mixamo-clips-manifest.json — names,
// guids, sha256, bytes; NO raw FBX in git, in_game_only). The Editor
// batchmode script (Assets/Concordia/Editor/MixamoHumanoidBatch.cs)
// consumes this plan on the build machine: for each clip it sets the
// ModelImporter to Humanoid and verifies isHuman/clipsFit. Run is
// proof-blocked-runner (needs Unity + the railed clip files).
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

export function buildPlan(manifest) {
  if (manifest.kind !== "mixamo-metadata-manifest")
    throw new Error(`unexpected manifest kind ${manifest.kind}`);
  const clips = manifest.rows.map((r) => ({
    name: r.name.replace(/\.fbx$/i, ""),
    file: r.name,
    guid: r.guid,
    sha256: r.sha256,
    bytes: r.bytes,
    licenseClass: r.license_class,
    // Where the clip lands in the Unity project once railed in
    // (plan §12 AN-01: Animations/Mixamo/*.fbx.meta).
    projectPath: `Assets/Concordia/Animations/Mixamo/${r.name}`,
    importer: { animationType: "Humanoid", avatarSetup: "CreateFromThisModel" },
  })).sort((a, b) => a.name.localeCompare(b.name));
  return { kind: "concordia-mixamo-humanoid-plan/v1",
    source: "docs/concordia/mixamo-clips-manifest.json",
    count: clips.length,
    totalBytes: clips.reduce((n, c) => n + c.bytes, 0),
    licenseClass: "in_game_only",
    note: "Metadata only. Raw Mixamo FBX is never committed or tradeable; conversion runs in Unity batchmode on the build machine against railed files.",
    clips };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root,
    "docs/concordia/mixamo-clips-manifest.json"), "utf8"));
  const plan = buildPlan(manifest);
  fs.writeFileSync(path.join(root, "docs/concordia/MIXAMO_HUMANOID_PLAN.json"),
    JSON.stringify(plan, null, 2) + "\n");
  console.log(`plan: ${plan.count} clips, ${plan.totalBytes} bytes, ${plan.licenseClass}`);
}
