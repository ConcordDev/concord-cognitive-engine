import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildTracker, trackerLine, trackedObjective }
  from "../../server/lib/concordia-quest-tracker.js";
import fs2 from "node:fs";
const entry = { questId: "TEST-q1", objectivesKnown: true, objectives: [
  { id: "TEST-o1", type: "reach_location", target: "TEST-place",
    description: "Reach TEST place", current: 1, required: 1, done: true },
  { id: "TEST-o2", type: "talk_to", target: "TEST-npc",
    description: null, current: 0, required: 1, done: false } ] };
describe("AD-A03 tracker + waypoints", () => {
  it("authored objectives really carry no coords (real content files)", () => {
    const dir = path.join(ROOT, "content/quests");
    let checked = 0;
    for (const f of fs2.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      for (const q of JSON.parse(read(path.join(dir, f)))) {
        for (const o of q.objectives ?? []) {
          checked++;
          assert.equal(o.x, undefined); assert.equal(o.coords, undefined);
          assert.equal(o.position, undefined);
        }
      }
    }
    assert.ok(checked > 50, "expected real authored objectives, got " + checked);
  });
  it("waypoint only from real registry; missing named, never guessed", () => {
    assert.equal(trackedObjective(entry).id, "TEST-o2");
    const missing = buildTracker(entry, { positions: {} });
    assert.deepEqual([missing.waypoint, missing.waypointReason],
      [null, "no-objective-coords"]);
    assert.equal(trackerLine(missing), "talk_to TEST-npc 0/1");
    const t = buildTracker(entry, {
      positions: { "TEST-npc": { x: 30, y: 5, z: 40, worldId: "TEST-world" } },
      playerPos: { x: 0, z: 0 } });
    assert.equal(t.distance, 50); // 3-4-5 exact
    assert.equal(t.bearingDeg, 36.9);
    assert.equal(trackerLine(t), "talk_to TEST-npc 0/1 — 50m");
    const noPlayer = buildTracker(entry, {
      positions: { "TEST-npc": { x: 30, z: 40 } } });
    assert.deepEqual([noPlayer.distance, noPlayer.distanceKnown], [null, false]);
    const done = buildTracker({ questId: "TEST-q", objectivesKnown: true,
      objectives: [{ ...entry.objectives[0] }] });
    assert.equal(done.state, "all-objectives-done");
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestTracker, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.tracker': false/);
  });
});
