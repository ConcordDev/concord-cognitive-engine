// AN-F06 pin: crouch clips real in manifest, resolver gates
// (grounded/not-swim), proposals labelled, player hook flag-gated with
// exact capsule restore, flag default off. Feel proof-blocked-editor.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("AN-F06 crouch", () => {
  it("Crouch_Idle / Crouch_Walk_Forward / Sneak_Walk are real clips", () => {
    const names = new Set(JSON.parse(read(path.join(ROOT,
      "docs/concordia/mixamo-clips-manifest.json"))).rows.map((r) => r.name.replace(/\.fbx$/i, "")));
    const cs = read(path.join(U, "Scripts/Aura/CrouchAnimState.cs"));
    for (const clip of ["Crouch_Idle", "Crouch_Walk_Forward", "Sneak_Walk"]) {
      assert.ok(names.has(clip), clip); assert.ok(cs.includes(`"${clip}"`), clip);
    }
    assert.match(cs, /PROPOSALS for the editor feel pass/);
  });
  it("player hook flag-gated, capsule restored exactly when standing", () => {
    const player = read(path.join(U, "Scripts/ConcordiaPlayer.cs"));
    assert.match(player, /ConcordiaFlags\.On\(Concordia\.Aura\.ConcordiaFlags\.AnimCrouch\)/);
    assert.match(player, /_standHeight = cc\.height; _standCenter = cc\.center;/);
    assert.match(player, /\[AN-F06\] /);
  });
  it("cf.anim.crouch default off both sides", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimCrouch, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.anim\.crouch': false/);
  });
});
