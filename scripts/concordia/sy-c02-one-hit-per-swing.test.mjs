
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// SY-C02 pin: one hit per target per swing — dedupe registry
// (server lib + C# mirror), swing-id idempotent (re-registering the
// same swing+target never double-counts), expiry by injected clock,
// and validateHit opt-in integration (no swing arg = legacy exactly).
// cf.combat.oneHitPerSwing default OFF.
import { SwingHitRegistry } from "../../server/lib/concordia-swing-registry.js";
import { validateHit } from "../../server/lib/combat-netcode.js";
describe("SY-C02 one hit per target per swing", () => {
  it("first hit accepted, repeats duplicate, other targets/swings fine", () => {
    const reg = new SwingHitRegistry();
    assert.equal(reg.beginSwing("s1", 1000).ok, true);
    assert.deepEqual(reg.registerHit("s1", "t1", 1010),
      { accepted: true, swingId: "s1", targetId: "t1", hitCount: 1 });
    const dup = reg.registerHit("s1", "t1", 1020);
    assert.equal(dup.accepted, false); assert.equal(dup.reason, "duplicate-hit");
    assert.equal(reg.registerHit("s1", "t2", 1030).accepted, true);
    reg.beginSwing("s2", 1040);
    assert.equal(reg.registerHit("s2", "t1", 1050).accepted, true);
    assert.equal(reg.hitCount("s1"), 2);
  });
  it("idempotent begin, unknown/ended/expired swings named, prune works", () => {
    const reg = new SwingHitRegistry({ ttlMs: 500 });
    reg.beginSwing("s1", 0);
    assert.equal(reg.beginSwing("s1", 100).reason, "already-open");
    reg.registerHit("s1", "t1", 100);
    assert.equal(reg.registerHit("nope", "t1", 100).reason, "unknown-swing");
    assert.equal(reg.registerHit("s1", "t2", 600).reason, "expired-swing");
    assert.equal(reg.prune(600), 1);
    assert.equal(reg.size, 0);
    reg.beginSwing("s3", 1000); reg.endSwing("s3");
    assert.equal(reg.registerHit("s3", "t1", 1010).reason, "unknown-swing");
    assert.equal(reg.registerHit("", "t1", 0).reason, "invalid-swing-id");
    assert.equal(reg.registerHit("s3", "", 0).reason, "invalid-target-id");
  });
  it("validateHit: swing opt-in dedupes, absent swing arg is legacy", () => {
    const reg = new SwingHitRegistry();
    reg.beginSwing("swing-9", Date.now());
    const args = { attacker: { id: "a", cityId: "c", position: { x: 0, y: 0, z: 0 } },
      victim: { id: "v", cityId: "c", position: { x: 1, y: 0, z: 0 } },
      weapon: {}, damage: 10 };
    assert.equal(validateHit(args).ok, true); // legacy, no dedupe
    assert.equal(validateHit(args).ok, true);
    const withSwing = { ...args, swing: { registry: reg, swingId: "swing-9" } };
    assert.equal(validateHit(withSwing).ok, true);
    const second = validateHit(withSwing);
    assert.equal(second.ok, false); assert.equal(second.reason, "duplicate_hit_per_swing");
  });
  it("C# mirror + flag default off both sides", () => {
    assert.match(read(path.join(U, "Scripts/Aura/SwingHitRegistry.cs")), /RegisterHit/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatOneHitPerSwing, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.combat\.oneHitPerSwing': false/);
  });
});
