// P0-05 pin: Mixamo clips metadata tooling + committed metadata manifest.
// No raw FBX in git (public repo = redistribution). TEST fixtures for the
// tool; the committed manifest is checked against ASSET_MANIFEST rows.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
describe("P0-05 mixamo clips secure remainder", () => {
  it("tool emits metadata-only rows (hash/bytes/guid, in_game_only)", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p005-TEST-"));
    fs.writeFileSync(path.join(tmp, "Dive_Roll.fbx"), "TESTFBX");
    fs.mkdirSync(path.join(tmp, "meta"));
    fs.writeFileSync(path.join(tmp, "meta/Dive_Roll.fbx.meta"), "fileFormatVersion: 2\nguid: 2de3ff1ed23114c649922daae736e9e0\n");
    const out = path.join(tmp, "out.json");
    execFileSync("node", [path.join(ROOT, "scripts/assets/mixamo-metadata.mjs"),
      "--dir", tmp, "--meta-dir", path.join(tmp, "meta"), "--family", "animations/mixamo", "--out", out]);
    const m = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(m.count, 1); assert.equal(m.totalBytes, 7);
    assert.equal(m.rows[0].license_class, "in_game_only");
    assert.equal(m.rows[0].guid, "2de3ff1ed23114c649922daae736e9e0");
    assert.match(m.rows[0].sha256, /^[0-9a-f]{64}$/);
    assert.ok(!("content" in m.rows[0]));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  it("committed clips manifest: 110 rows, 68,148,336 B, agrees with ASSET_MANIFEST", () => {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/concordia/mixamo-clips-manifest.json"), "utf8"));
    assert.equal(m.count, 110); assert.equal(m.totalBytes, 68148336);
    assert.ok(m.rows.every((r) => r.license_class === "in_game_only"));
    const dive = m.rows.find((r) => r.name === "Dive_Roll.fbx");
    assert.equal(dive.guid, "2de3ff1ed23114c649922daae736e9e0");
    const am = JSON.parse(fs.readFileSync(path.join(ROOT,
      "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
    const fbx = am.rows.filter((r) => r.family === "animations/mixamo" && r.path.endsWith(".fbx"));
    assert.equal(fbx.length, 110);
    const byName = new Map(fbx.map((r) => [path.basename(r.path), r]));
    for (const r of m.rows) {
      const a = byName.get(r.name); assert.ok(a, r.name);
      assert.equal(r.sha256, a.sha256, r.name); assert.equal(r.bytes, a.bytes, r.name);
      assert.equal(a.license_class, "in_game_only");
    }
  });
});
