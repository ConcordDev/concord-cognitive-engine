import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveBossBar, bossPhase, presenterTransition }
  from "../../server/lib/concordia-boss-presenter.js";
import { compileCreatures }
  from "../../server/lib/concordia-creatures-compile.js";
import { readdirSync } from "node:fs";
describe("SY-C31 boss presenter + bar", () => {
  it("boss registry honest-empty from real creature rows; null boss hidden named", () => {
    const rows = [];
    for (const land of readdirSync(path.join(ROOT, "content/world"),
        { withFileTypes: true })) {
      if (!land.isDirectory()) continue;
      try { rows.push(...JSON.parse(read(
        `content/world/${land.name}/creatures.json`))); } catch {}
    }
    const compiled = compileCreatures(rows);
    assert.deepEqual(compiled.bosses, []);
    const out = deriveBossBar({ boss: null });
    assert.equal(out.visible, false);
    assert.match(out.reason, /no authored boss flag/);
  });
  it("TEST boss: bar from server hp, phases only from supplied table", () => {
    const boss = { id: "TEST_boss", name: "TEST Boss", hp: 250,
      maxHp: 1000,
      phases: [{ atFraction: 0.66, label: "TEST phase 2" },
               { atFraction: 0.33, label: "TEST phase 3" }] };
    const out = deriveBossBar({ boss, previousHp: 400 });
    assert.equal(out.visible, true); assert.equal(out.fraction, 0.25);
    assert.equal(out.ghostFraction, 0.4);
    assert.equal(out.phase.phaseIndex, 2);
    assert.equal(out.phase.label, "TEST phase 3");
    const noPhases = deriveBossBar({ boss: { ...boss, phases: null } });
    assert.equal(noPhases.phase.phaseIndex, 0);
    assert.match(noPhases.phase.note, /none invented/);
    assert.equal(bossPhase(boss.phases, 0.9).phaseIndex, 0);
    assert.equal(deriveBossBar({ boss: { ...boss, hp: 0 } }).state,
      "defeated");
    assert.equal(deriveBossBar({ boss: { id: "TEST_x" } }).reason
      .startsWith("no-server-hp"), true);
  });
  it("presenter state machine legal/illegal transitions", () => {
    assert.deepEqual(presenterTransition("hidden", "show"),
      { ok: true, state: "intro" });
    assert.equal(presenterTransition("intro", "introDone").state, "active");
    assert.equal(presenterTransition("active", "phaseCrossed").state,
      "phase-change");
    assert.equal(presenterTransition("active", "hpZero").state, "defeated");
    assert.equal(presenterTransition("defeated", "show").ok, false);
    assert.equal(presenterTransition("hidden", "hpZero").ok, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HudBossPresenter, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hud\.bossPresenter': false/);
  });
});
