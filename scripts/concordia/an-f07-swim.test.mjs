// AN-F07 pin: Treading_Water/Swimming_To_Edge real, NO swim-forward
// clip in manifest (gap named, null not substituted), resolver wired
// flag-gated with honest inSwimVolume=false until B11 water volumes.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("AN-F07 swim", () => {
  it("tread/exit clips real; swim-forward absent from manifest", () => {
    const names = new Set(JSON.parse(read(path.join(ROOT,
      "docs/concordia/mixamo-clips-manifest.json"))).rows.map((r) => r.name.replace(/\.fbx$/i, "")));
    assert.ok(names.has("Treading_Water") && names.has("Swimming_To_Edge"));
    assert.ok(![...names].some((n) => /^Swimming(?!_To_Edge)/.test(n)),
      "no swim-forward clip exists to claim");
    const cs = read(path.join(U, "Scripts/Aura/SwimAnimState.cs"));
    assert.match(cs, /SwimForwardClip = null/);
    assert.match(cs, /never papered over/);
  });
  it("player hook flag-gated, honest Dry until water volumes (B11)", () => {
    const player = read(path.join(U, "Scripts/ConcordiaPlayer.cs"));
    assert.match(player, /ConcordiaFlags\.AnimSwim/);
    assert.match(player, /SwimAnimState\.Resolve\(\s*\n?\s*false, false,/);
    assert.match(player, /InSwimVolume = false/); // existing honest hardcode
  });
  it("cf.anim.swim default off both sides", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimSwim, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.anim\.swim': false/);
  });
});
