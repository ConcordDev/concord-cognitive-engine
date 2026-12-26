
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// AN-F15 pin: stagger presentation by ActorState StaggerTier +
// hit direction + stance. Clips real-or-null named; tier is an
// input (poise model decides, presentation reads). AN-F14
// cross-lane. cf.anim.combat off = null.
import { staggerPlan } from "./stagger-presentation.mjs";
describe("AN-F15 stagger + knockdown + get-up", () => {
  it("tier clips: flinch/rocked-front/rocked-right/knockdown real", () => {
    const cases = [
      [{ tier: "Flinch" }, "Hit_Reaction"],
      [{ tier: "Rocked", hitAngleDeg: 0 }, "Standing_React_Large_From_Front"],
      [{ tier: "Rocked", hitAngleDeg: 90 }, "Standing_React_Small_From_Right"],
      [{ tier: "Knockdown" }, "Livershot_Knockdown"],
      [{ tier: "None", stance: "Downed" }, "Prone_Idle"],
      [{ tier: "None", stance: "Downed", gettingUp: true }, "Getting_Up_From_Prone"],
      [{ tier: "None", gettingUp: true }, "Getting_Up"],
    ];
    for (const [input, clip] of cases) {
      const plan = staggerPlan({ ...input, flagOn: true });
      assert.equal(plan.clip, clip, JSON.stringify(input));
      assert.ok(MANIFEST.has(clip), clip);
    }
  });
  it("gaps named: rocked left/back, generic knockdown note", () => {
    for (const a of [-90, 180]) {
      const plan = staggerPlan({ tier: "Rocked", hitAngleDeg: a, flagOn: true });
      assert.equal(plan.clip, null); assert.match(plan.gap, /MISSING/);
    }
    assert.match(staggerPlan({ tier: "Knockdown", flagOn: true }).note, /liver-shot/);
    assert.equal(staggerPlan({ tier: "None", flagOn: true }).clip, null);
    assert.equal(staggerPlan({ tier: "Bogus", flagOn: true }).gap, "unknown-tier");
  });
  it("flag off null; C# mirror; tier names match ActorState source", () => {
    assert.equal(staggerPlan({ tier: "Flinch", flagOn: false }), null);
    const actor = read(path.join(U, "Scripts/Core/ActorState.cs"));
    for (const tier of ["None", "Flinch", "Rocked", "Knockdown"])
      assert.ok(actor.includes(tier), tier);
    assert.match(read(path.join(U, "Scripts/Aura/StaggerPresentation.cs")), /Livershot_Knockdown/);
  });
});
