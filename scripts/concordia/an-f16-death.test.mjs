
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// AN-F16 pin: directional death presentation. Only front death
// clip exists in manifest (Falling_Back_Death); back/left/right
// null+named — Falling_To_Landing is a fall, not a death
// substitute. Already-downed and not-dead never trigger. AN-F14
// cross-lane. cf.anim.combat off = null.
import { deathPlan } from "./death-presentation.mjs";
describe("AN-F16 death animations (directional)", () => {
  it("front death real; other directions null named", () => {
    const front = deathPlan({ dead: true, hitAngleDeg: 0, flagOn: true });
    assert.equal(front.clip, "Falling_Back_Death");
    assert.ok(MANIFEST.has(front.clip));
    assert.equal(front.terminal, true);
    for (const a of [90, -90, 180]) {
      const plan = deathPlan({ dead: true, hitAngleDeg: a, flagOn: true });
      assert.equal(plan.clip, null, `${a}`);
      assert.match(plan.gap, /MISSING/);
      assert.equal(plan.terminal, true); // death state holds even without clip
    }
    assert.ok(MANIFEST.has("Falling_To_Landing")); // exists but not substituted
  });
  it("no double death, no death while alive, invalid angle named", () => {
    assert.equal(deathPlan({ dead: true, stance: "Downed", flagOn: true }).reason,
      "already-downed");
    assert.equal(deathPlan({ dead: false, flagOn: true }).reason, "not-dead");
    assert.equal(deathPlan({ dead: true, hitAngleDeg: NaN, flagOn: true }).gap,
      "invalid-angle");
  });
  it("flag off null; C# mirror", () => {
    assert.equal(deathPlan({ dead: true, hitAngleDeg: 0, flagOn: false }), null);
    assert.match(read(path.join(U, "Scripts/Aura/DeathPresentation.cs")), /Falling_Back_Death/);
  });
});
