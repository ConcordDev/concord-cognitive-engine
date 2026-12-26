import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveNpcSchedule, scheduleAtPhase, BLOCKS_PER_DAY }
  from "../../server/lib/concordia-npc-schedules.js";
describe("AD-A23 NPC schedules", () => {
  it("deterministic derivation over real substrate, 8 blocks", () => {
    const npc = { id: "TEST-npc-1", archetype: "guard",
      spawn_location: JSON.stringify({ x: 10, z: 20 }) };
    const a = deriveNpcSchedule(npc, "2026-12-24");
    const b = deriveNpcSchedule(npc, "2026-12-24");
    assert.equal(a.ok, true);
    assert.equal(a.blocks.length, BLOCKS_PER_DAY);
    assert.deepEqual(a.blocks, b.blocks); // same seed, same schedule
    assert.equal(a.archetypeKnownToScheduleLib, true);
    const at = scheduleAtPhase(a, 0.75);
    assert.ok(at.activity_kind && at.segment);
    console.log("AD-A23 guard blocks",
      a.blocks.map((x) => x.activity_kind).join("/"));
  });
  it("unknown archetype fallback labelled; missing id refused", () => {
    const r = deriveNpcSchedule({ id: "TEST-npc-2",
      archetype: "no-such-archetype-xyz" }, "s1");
    assert.equal(r.archetypeKnownToScheduleLib, false);
    assert.match(r.fallbackLabelled, /default/);
    assert.equal(deriveNpcSchedule({}, "s1").ok, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldNpcSchedules, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.npcSchedules': false/);
  });
});
