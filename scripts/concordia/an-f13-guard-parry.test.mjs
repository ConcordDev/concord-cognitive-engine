
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// AN-F13 pin: guard/parry PRESENTATION reads HitResolver outcomes —
// it never decides them. Guard clips real; parry + guard-break clips
// null+named. Cross-lane AN-F08 (upper-body layer) + AN-03 labelled.
// cf.anim.combat off = null.
import { guardParryPlan, PARRY_WINDOW } from "./guard-parry.mjs";
describe("AN-F13 guard + parry pose", () => {
  it("guard idle/impact clips by shield, all manifest-real", () => {
    const idle = guardParryPlan({ stance: "Guarding", shield: true, flagOn: true });
    assert.equal(idle.clip, "Sword_And_Shield_Block_Idle");
    assert.equal(guardParryPlan({ stance: "Guarding", shield: false, flagOn: true }).clip,
      "Block");
    const blocked = guardParryPlan({ outcome: "Blocked", shield: true, flagOn: true });
    assert.equal(blocked.clip, "Sword_And_Shield_Impact");
    for (const c of [idle.clip, blocked.clip]) assert.ok(MANIFEST.has(c), c);
  });
  it("parry/guard-break: outcome honoured, clip gap named, counter passthrough", () => {
    const parry = guardParryPlan({ outcome: "Parried", counterOpening: true, flagOn: true });
    assert.equal(parry.clip, null);
    assert.match(parry.gap, /parry/);
    assert.equal(parry.counterOpening, true);
    const broken = guardParryPlan({ outcome: "GuardBroken", flagOn: true });
    assert.equal(broken.clip, null); assert.match(broken.gap, /guard-break/);
    // Presentation must not invent an outcome:
    assert.equal(guardParryPlan({ outcome: "Bogus", flagOn: true }).gap, "unknown-outcome");
    assert.equal(guardParryPlan({ stance: "Neutral", flagOn: true }).clip, null);
  });
  it("parry window tuning-pending; flag off null; C# mirror", () => {
    assert.equal(PARRY_WINDOW.tuningPending, true);
    assert.ok(PARRY_WINDOW.windowMs > 0);
    assert.equal(guardParryPlan({ stance: "Guarding", shield: true, flagOn: false }), null);
    assert.match(read(path.join(U, "Scripts/Aura/GuardParryPresentation.cs")),
      /Sword_And_Shield_Block_Idle/);
  });
});
