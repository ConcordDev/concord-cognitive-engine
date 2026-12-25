import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createCaster, cast, normalizeSpell }
  from "../../server/lib/concordia-spellcasting.js";
const skills = JSON.parse(read("content/skills.json"));
const arc = skills.find((s) => s.id === "dtu_lattice_arc_v1");
describe("SY-C37 spellcasting", () => {
  it("real mana row from content/skills.json casts and spends", () => {
    assert.equal(arc.resource_bar, "mana");
    const c = createCaster({ spells: skills, mana: { value: 50, max: 50 } });
    const r = cast(c, "dtu_lattice_arc_v1", { nowMs: 0 });
    assert.equal(r.ok, true); assert.equal(r.spent, arc.bar_cost);
    assert.equal(r.remaining, 50 - arc.bar_cost);
    assert.equal(r.cooldownTuningPending, true); // no cooldown in data
  });
  it("insufficient mana and unknown spell refused by name", () => {
    const c = createCaster({ spells: skills, mana: { value: 1, max: 50 } });
    assert.match(cast(c, "dtu_lattice_arc_v1").reason, /insufficient-mana/);
    assert.equal(cast(c, "fireball_of_invention").reason, "unknown-spell");
  });
  it("empty spellbook is honest, stamina rows use stamina pool", () => {
    assert.equal(cast(createCaster({}), "x").reason, "spellbook-empty-honest");
    const c = createCaster({ spells: skills, stamina: { value: 100, max: 100 } });
    assert.equal(cast(c, "dtu_swordsmanship_v1").resource, "stamina");
    assert.equal(normalizeSpell({ id: "bad", resource_bar: "souls",
      bar_cost: 1 }), null);
  });
  it("cooldown from row data enforced; projectile delivery reuses SY-C25", () => {
    const row = { id: "s1", resource_bar: "mana", bar_cost: 5,
      cooldown_ms: 2000, delivery: "projectile" };
    const c = createCaster({ spells: [row], mana: { value: 50, max: 50 } });
    const r = cast(c, "s1", { nowMs: 0, origin: {x:0,y:0,z:0},
      direction: {x:1,y:0,z:0}, projectileSpeed: 30 });
    assert.equal(r.ok, true); assert.equal(r.projectile.alive, true);
    assert.equal(cast(c, "s1", { nowMs: 1000, origin: {x:0,y:0,z:0},
      direction: {x:1,y:0,z:0}, projectileSpeed: 30 }).reason, "on-cooldown");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatSpellcasting, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.spellcasting': false/);
  });
});
