
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// SY-C06 pin: server-authoritative stamina model. Rates/max cite
// existing tuning (player-stamina.js, city-presence 100,
// HitResolver BlockStaminaFactor 0.55 — verified in source);
// combat action costs are labelled tuning-pending, not canon.
// cf.combat.stamina default OFF.
import { createStamina, spend, blockDrain, tick, COSTS, RATES }
  from "../../server/lib/concordia-stamina-model.js";
describe("SY-C06 stamina model", () => {
  it("rates match existing player-stamina tuning in source", () => {
    const src = read("server/lib/player-stamina.js");
    assert.match(src, /REGEN_REST\s+= 5\.0/);
    assert.match(src, /DRAIN_SPRINTING\s+= 1\.5/);
    assert.match(src, /DRAIN_CLIMBING\s+= 1\.0/);
    assert.match(src, /DRAIN_SWIMMING\s+= 0\.6/);
    assert.match(src, /REGEN_EXHAUSTED\s+= 2\.5/);
    assert.match(src, /EXHAUSTED_RECOVERY_AT = 25/);
    assert.deepEqual({ ...RATES }, { rest: 5, sprinting: -1.5, climbing: -1,
      swimming: -0.6, exhausted: 2.5 });
    assert.match(read(path.join(U, "Scripts/Core/HitResolver.cs")),
      /BlockStaminaFactor = 0\.55f/);
    assert.equal(COSTS.tuningPending, true);
  });
  it("spend is atomic: insufficient rejects whole, never partial", () => {
    const s = createStamina({ value: 20 });
    assert.equal(spend(s, "heavyAttack").ok, true);
    assert.equal(s.value, 20 - COSTS.heavyAttack);
    const poor = createStamina({ value: 5 });
    const r = spend(poor, "heavyAttack");
    assert.equal(r.ok, false); assert.equal(r.reason, "insufficient-stamina");
    assert.equal(poor.value, 5);
    assert.equal(spend(poor, "bogus").reason, "unknown-action");
    const empty = createStamina({ value: COSTS.dodge });
    spend(empty, "dodge");
    assert.equal(empty.value, 0); assert.equal(empty.state, "exhausted");
    assert.equal(spend(empty, "lightAttack").reason, "exhausted");
  });
  it("block drain uses 0.55 factor, clamps at 0 with guard-break signal", () => {
    const s = createStamina({ value: 100 });
    const r = blockDrain(s, 20);
    assert.equal(r.drained, 11); assert.equal(s.value, 89);
    assert.equal(r.guardBroken, false);
    const weak = createStamina({ value: 5 });
    const br = blockDrain(weak, 20);
    assert.equal(weak.value, 0); assert.equal(br.guardBroken, true);
    assert.equal(weak.state, "exhausted");
  });
  it("tick: regen/drain by state, exhausted recovers at 25, clamp 0..max", () => {
    const s = createStamina({ value: 50 });
    tick(s, 2, "rest"); assert.equal(s.value, 60);
    tick(s, 10, "sprinting"); assert.equal(s.value, 45);
    const tired = createStamina({ value: 1 });
    tick(tired, 2, "sprinting");
    assert.equal(tired.value, 0); assert.equal(tired.state, "exhausted");
    tick(tired, 10, "rest"); // exhausted regen 2.5/s regardless
    assert.equal(tired.value, 25); assert.equal(tired.state, "rest");
    const full = createStamina({ value: 99 });
    tick(full, 10, "rest"); assert.equal(full.value, 100);
    assert.equal(tick(full, -5, "rest").reason, "invalid-dt");
    assert.equal(createStamina({}).max, 100);
  });
  it("C# mirror + flag default off both sides", () => {
    assert.match(read(path.join(U, "Scripts/Aura/StaminaModel.cs")), /BlockStaminaFactor = 0\.55f/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatStamina, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.combat\.stamina': false/);
  });
});
