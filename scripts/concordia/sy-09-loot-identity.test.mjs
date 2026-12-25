import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { mapCreatureKill, createKillDispatcher }
  from "../../server/lib/concordia-loot-identity.js";
import { deriveHostileId } from "../../server/lib/concordia-hostile-id.js";
describe("SY-09 loot identity", () => {
  it("kill maps to onNpcDeath shape with SY-C20 stable id", () => {
    assert.match(read("server/lib/npc-legacy.js"),
      /export function onNpcDeath\(db, npc, opts/);
    const kill = { worldId: "fantasy", spawnKey: "TEST-spawn-1",
      archetype: "wolf", killerId: "TEST-user" };
    const m = mapCreatureKill(kill);
    assert.equal(m.ok, true);
    assert.equal(m.deathId, deriveHostileId(kill).id);
    assert.deepEqual([m.npc.id, m.npc.world_id, m.npc.archetype,
      m.opts.killerId, m.opts.cause],
      [m.deathId, "fantasy", "wolf", "TEST-user", "combat"]);
    // Same spawn re-derives the same death identity (replay-safe):
    assert.equal(mapCreatureKill(kill).deathId, m.deathId);
  });
  it("missing/invalid identity refused; dispatch dedupes replay", () => {
    assert.equal(mapCreatureKill({ worldId: "fantasy" }).reason,
      "missing-spawn-identity");
    assert.equal(mapCreatureKill({ hostileId: "session-random-123" }).reason,
      "invalid-hostile-id");
    assert.equal(createKillDispatcher({}).reason, "onNpcDeath-required");
    const calls = [];
    const d = createKillDispatcher({ onNpcDeath: (db, npc, opts) => {
      calls.push([npc.id, opts.killerId]);
      return { ok: true, action: "recorded" }; } });
    const kill = { worldId: "fantasy", spawnKey: "TEST-spawn-2",
      archetype: "boar", killerId: "TEST-user" };
    assert.equal(d.dispatch(null, kill).already, false);
    assert.equal(d.dispatch(null, kill).already, true);
    assert.equal(calls.length, 1); // replayed kill dispatches once
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ LootIdentity, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.loot\.identity': false/);
  });
});
