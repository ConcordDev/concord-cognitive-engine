import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { busGains, cueFor, normalizeMixerSettings }
  from "../../server/lib/concordia-combat-audio-mixer.js";
describe("AU-P04 combat audio mixer", () => {
  it("settings clamp, mute silences every bus", () => {
    assert.equal(normalizeMixerSettings({ master: 5 }).master, 1);
    assert.equal(normalizeMixerSettings({ combat: -1 }).combat, 0);
    const g = busGains({ muted: true }, { lastCombatAtMs: 0, nowMs: 0 });
    assert.deepEqual([g.combat, g.ambience, g.ui], [0, 0, 0]);
  });
  it("combat ducks ambience, recovers, combat bus unducked", () => {
    const base = busGains({}, { nowMs: 100000 });
    assert.equal(base.ambience, 1);
    const ducked = busGains({}, { lastCombatAtMs: 0, nowMs: 100 });
    assert.ok(ducked.ambience < 0.4 && ducked.ambience > 0.3); // -9dB
    assert.equal(ducked.combat, 1);
    const recovering = busGains({}, { lastCombatAtMs: 0, nowMs: 1050 });
    assert.ok(recovering.ambience > ducked.ambience
      && recovering.ambience < 1);
    assert.equal(busGains({}, { lastCombatAtMs: 0, nowMs: 2000 }).ambience, 1);
  });
  it("assets real-or-missing named; footstep asset exists in tree", () => {
    const hit = cueFor("combat:hit");
    assert.equal(hit.playable, false); assert.match(hit.missing, /honest-missing/);
    const step = cueFor("footstep");
    assert.equal(step.playable, true);
    assert.ok(fs.existsSync(path.join(ROOT,
      "apps/concordia-living-world/unity-client/Assets/Concordia/Resources",
      step.asset)));
    assert.equal(cueFor("explosion").ok, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AudioCombatMixer, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.audio\.combatMixer': false/);
  });
});
