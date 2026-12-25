// AN-F05 pin: clips exist in the real Mixamo manifest, resolver +
// thresholds in C#, player hook flag-gated with snapshot grounded
// (isGrounded loose end), flag default off both sides. Feel proof
// (Aura Verify F-05) proof-blocked-editor/runner.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("AN-F05 jump / fall / land", () => {
  it("Jumping_Up / Falling_Idle / Falling_To_Landing are real manifest clips", () => {
    const manifest = JSON.parse(read(path.join(ROOT, "docs/concordia/mixamo-clips-manifest.json")));
    const names = new Set(manifest.rows.map((r) => r.name.replace(/\.fbx$/i, "")));
    const cs = read(path.join(U, "Scripts/Aura/AirborneAnimState.cs"));
    for (const clip of ["Jumping_Up", "Falling_Idle", "Falling_To_Landing"]) {
      assert.ok(names.has(clip), clip);
      assert.ok(cs.includes(`"${clip}"`), clip);
    }
  });
  it("player: flag-gated snapshot grounded + transition clip log", () => {
    const player = read(path.join(U, "Scripts/ConcordiaPlayer.cs"));
    assert.match(player, /AnimJumpFallLand\)\s*\n?\s*\? _wasGrounded : cc\.isGrounded/);
    assert.match(player, /\[AN-F05\] " \+ phase \+ " clip="/);
    assert.match(player, /person\?\.\Land\(\)/); // legacy land still runs
  });
  it("cf.anim.jumpFallLand default off both sides", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimJumpFallLand, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.anim\.jumpFallLand': false/);
  });
});
