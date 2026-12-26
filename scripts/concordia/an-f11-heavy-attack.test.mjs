
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// AN-F11 pin: heavy attack presentation plan — clips real-or-null,
// timing/shake/trail values cited from existing CombatMotion/
// CombatFeel constants (verified in source, not invented). Flag
// cf.anim.combat off = null plan (legacy). Feel proof-blocked-editor;
// upper-body layer AN-F08 cross-lane.
import { heavyAttackPlan, HEAVY_CLIPS } from "./heavy-attack.mjs";
describe("AN-F11 heavy attack presentation", () => {
  it("clips: sword/muay-thai/generic real, other styles null named", () => {
    for (const row of Object.values(HEAVY_CLIPS))
      if (row.clip) assert.ok(MANIFEST.has(row.clip), row.clip);
    assert.equal(heavyAttackPlan({ style: "Sword", heavy: true, flagOn: true }).clip,
      "Great_Sword_Slash");
    assert.equal(heavyAttackPlan({ style: "MuayThai", heavy: true, flagOn: true }).clip,
      "Roundhouse_Kick");
    const karate = heavyAttackPlan({ style: "Karate", heavy: true, flagOn: true });
    assert.equal(karate.clip, null); assert.match(karate.gap, /Karate/);
    assert.equal(heavyAttackPlan({ style: "Sword", heavy: false, flagOn: true }).clip,
      "One_Hand_Sword_Combo");
  });
  it("timing values match existing CombatMotion/CombatFeel source", () => {
    const motion = read(path.join(U, "Scripts/CombatMotion.cs"));
    assert.match(motion, /heavy \? d \* 1\.28f/);
    assert.match(motion, /Duration\(heavy, style\) \* 0\.36f/);
    assert.match(motion, /Duration\(heavy, style\) \* 0\.55f/);
    const feel = read(path.join(U, "Scripts/CombatFeel.cs"));
    assert.match(feel, /heavy \? 0\.22f : 0\.12f/);
    assert.match(feel, /heavy \? 0\.22f : 0\.12f/); // trail time too
    const plan = heavyAttackPlan({ style: "Sword", heavy: true, connected: true, flagOn: true });
    assert.equal(plan.durationScale, 1.28);
    assert.equal(plan.contactFraction, 0.36);
    assert.equal(plan.comboOpenFraction, 0.55);
    assert.equal(plan.shakeBase, 0.22);
    assert.equal(plan.trailSec, 0.22);
    assert.equal(heavyAttackPlan({ style: "Sword", heavy: true, connected: false, flagOn: true }).shakeBase, 0.05);
    assert.equal(heavyAttackPlan({ style: "Sword", heavy: false, connected: true, flagOn: true }).durationScale, 1);
  });
  it("flag off = null plan; C# mirror present", () => {
    assert.equal(heavyAttackPlan({ style: "Sword", heavy: true, flagOn: false }), null);
    assert.equal(heavyAttackPlan({ style: "Sword", heavy: true }), null);
    assert.match(read(path.join(U, "Scripts/Aura/HeavyAttackPresentation.cs")), /Great_Sword_Slash/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimCombat, false \}/);
  });
});
