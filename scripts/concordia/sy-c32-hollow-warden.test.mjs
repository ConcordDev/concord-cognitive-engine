import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { HOLLOW_WARDEN, bossRegistry, createWardenEncounter,
  applyWardenHit, wardenPresenter }
  from "../../server/lib/concordia-hollow-warden.js";
import { DUNGEON_ENCOUNTERS } from "../../server/lib/dungeon-instance.js";
import { resolvedDamageCap } from "../../server/lib/combat-limits.js";
describe("SY-C32 Hollow Warden", () => {
  it("boss stats are the authored encounter verbatim; registry honest", () => {
    assert.equal(HOLLOW_WARDEN, DUNGEON_ENCOUNTERS.hollow_warden);
    assert.equal(HOLLOW_WARDEN.baseHp, 4000);
    assert.deepEqual(HOLLOW_WARDEN.phases.map((p) => p.name),
      ["guarded", "sundered", "desperate"]);
    const reg = bossRegistry();
    assert.deepEqual(reg.authoredEncounters.sort(),
      ["hollow_warden", "tide_colossus"]);
    assert.deepEqual(reg.creatureBossFlags, []);
    assert.match(reg.note, /licence-blocked/);
  });
  it("hp scaling derivation + cap reject + phases + presenter + defeat", () => {
    const solo = createWardenEncounter({}).encounter;
    assert.equal(solo.maxHp, 4000); assert.equal(solo.phaseName, "guarded");
    assert.equal(createWardenEncounter({ partySize: 2 }).encounter.maxHp, 6400);
    assert.equal(createWardenEncounter({ partySize: 0 }).ok, false);
    const cap = resolvedDamageCap();
    const over = applyWardenHit(solo, { userId: "TEST_u", damage: cap + 1 });
    assert.equal(over.ok, false); assert.equal(solo.hp, 4000);
    let sawSundered = false, last;
    while (solo.status === "active") {
      last = applyWardenHit(solo, { userId: "TEST_u", damage: cap });
      assert.equal(last.ok, true);
      if (last.phaseName === "sundered") sawSundered = true;
      if (last.presenter.visible)
        assert.equal(last.presenter.phase.label,
          last.phaseIndex === 0 ? null : last.phaseName);
    }
    assert.equal(sawSundered, true);
    assert.equal(solo.status, "defeated"); assert.equal(solo.hp, 0);
    assert.equal(last.presenter.state, "defeated");
    assert.equal(applyWardenHit(solo, { userId: "TEST_u", damage: 1 }).reason,
      "encounter-not-active");
    assert.equal(wardenPresenter(createWardenEncounter({}).encounter).fraction, 1);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatHollowWarden, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.hollowWarden': false/);
  });
});
