import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { validateThrowableDesign, throwGate, throwProjectile,
  stepProjectile, blastEffect }
  from "../../server/lib/concordia-creative-throwables.js";
import { CREATIVE_LABEL } from "../../server/lib/concordia-creative-bridge.js";
const design = { designId: "TEST_throw", subkind: "throwable",
  label: CREATIVE_LABEL, licence: "TEST-licence" };
describe("SY-04 explosives/throwables (Creative)", () => {
  it("CI-08 label+licence gate; no engineering verdict claim", () => {
    assert.equal(validateThrowableDesign(design).ok, true);
    assert.match(validateThrowableDesign({ ...design, licence: "none" })
      .errors.join(), /licence-gate/);
    assert.match(validateThrowableDesign({ ...design, label: "x" })
      .errors.join(), /missing-non-physics-label/);
    assert.match(validateThrowableDesign({ ...design, verdict: "PASS" })
      .errors.join(), /claims-engineering-verdict/);
    assert.match(validateThrowableDesign({ ...design, subkind: "gun" })
      .errors.join(), /unknown-throwable-subkind/);
  });
  it("Creative-only + Court/Hub refusal; throw via SY-C25; blast falloff", () => {
    assert.equal(throwGate({ design, mode: "survival" }).reason,
      "creative-mode-only");
    assert.equal(throwGate({ design, mode: "creative",
      flowerLaw: true }).reason, "court-flower-law");
    assert.equal(throwGate({ design, mode: "creative", flowerLaw: true,
      inArena: true }).ok, true);
    assert.equal(throwGate({ design, mode: "creative",
      inHubSafeZone: true }).reason, "hub-safe-zone");
    const gate = throwGate({ design, mode: "creative" });
    assert.equal(gate.gore, false);
    const thrown = throwProjectile(gate, { origin: { x: 0, y: 1, z: 0 },
      velocity: { x: 10, y: 0, z: 0 }, shooterId: "TEST_u", nowMs: 0 });
    assert.equal(thrown.ok, true);
    const step = stepProjectile(thrown.projectile,
      { dtMs: 100, nowMs: 100, targets: [] });
    assert.equal(step.outcome, "flying");
    assert.equal(throwProjectile({ ok: false, reason: "x" }, {}).ok, false);
    const blast = blastEffect({ centre: { x: 0, z: 0 }, radiusM: 10,
      maxEffect: 100, targets: [
        { id: "TEST_centre", position: { x: 0, z: 0 } },
        { id: "TEST_half", position: { x: 5, z: 0 } },
        { id: "TEST_out", position: { x: 11, z: 0 } }] });
    assert.deepEqual(blast.effects.map((e) => [e.targetId, e.effect]),
      [["TEST_centre", 100], ["TEST_half", 50]]);
    assert.equal(blast.gore, false);
    assert.equal(blastEffect({ centre: { x: 0, z: 0 } }).reason,
      "radius-and-max-required");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CreativeThrowables, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.creative\.throwables': false/);
  });
});
