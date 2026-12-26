// AN-01 pin: plan reconciles 110 clips / 68,148,336 bytes with the B2
// metadata manifest (guid+sha per clip, in_game_only, Humanoid importer
// target), committed plan byte-stable, NO raw Mixamo FBX tracked in
// git, batchmode script is dry-run-default and fails on missing clips.
// Conversion run: proof-blocked-runner.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlan } from "./mixamo-humanoid-plan.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT,
  "docs/concordia/mixamo-clips-manifest.json"), "utf8"));
describe("AN-01 Mixamo 110 -> Humanoid (batchmode plan)", () => {
  const plan = buildPlan(manifest);
  it("110 clips, exact bytes, every guid/sha carried, in_game_only", () => {
    assert.equal(plan.count, 110);
    assert.equal(plan.totalBytes, 68148336);
    assert.equal(manifest.count, 110);
    assert.equal(manifest.totalBytes, 68148336);
    const byName = new Map(manifest.rows.map((r) => [r.name, r]));
    for (const c of plan.clips) {
      const src = byName.get(c.file);
      assert.ok(src, c.file);
      assert.equal(c.guid, src.guid); assert.equal(c.sha256, src.sha256);
      assert.equal(c.licenseClass, "in_game_only");
      assert.equal(c.importer.animationType, "Humanoid");
      assert.ok(c.projectPath.startsWith("Assets/Concordia/Animations/Mixamo/"));
    }
    const dive = plan.clips.find((c) => c.name === "Dive_Roll");
    assert.ok(dive.guid.startsWith("2de3ff1e"), dive.guid); // plan §12 anchor
  });
  it("committed plan matches recomputation", () => {
    const committed = JSON.parse(fs.readFileSync(path.join(ROOT,
      "docs/concordia/MIXAMO_HUMANOID_PLAN.json"), "utf8"));
    assert.deepEqual(committed, plan);
  });
  it("no raw Mixamo FBX tracked in git", () => {
    const tracked = execFileSync("git", ["ls-files",
      "apps/concordia-living-world/unity-client/Assets/Concordia/Animations"],
      { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
    assert.deepEqual(tracked.filter((f) => /\.fbx$/i.test(f)), []);
  });
  it("batchmode script: dry-run default, missing fails, isHuman verified", () => {
    const cs = fs.readFileSync(path.join(ROOT,
      "apps/concordia-living-world/unity-client/Assets/Concordia/Editor/MixamoHumanoidBatch.cs"), "utf8");
    assert.match(cs, /DRY RUN/);
    assert.match(cs, /ModelImporterAnimationType\.Human/);
    assert.match(cs, /avatar\.isHuman/);
    assert.match(cs, /EditorApplication\.Exit\(ok \? 0 : 1\)/);
    assert.match(cs, /MISSING \{clip\.name\}/);
  });
});
