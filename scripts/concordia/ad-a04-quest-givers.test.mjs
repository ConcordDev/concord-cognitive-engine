import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveGiverMarkers } from "../../server/lib/concordia-quest-givers.js";
import fs2 from "node:fs";
describe("AD-A04 quest givers marked", () => {
  it("real authored quests: giver data exists and derives markers", () => {
    const dir = path.join(ROOT, "content/quests");
    const quests = [];
    for (const f of fs2.readdirSync(dir).filter((x) => x.endsWith(".json")))
      quests.push(...JSON.parse(read(path.join(dir, f))));
    assert.ok(quests.length >= 50);
    const withGiver = quests.filter((q) => q.giver_npc_id);
    assert.ok(withGiver.length > quests.length / 2,
      `givers ${withGiver.length}/${quests.length}`);
    const r = deriveGiverMarkers({ quests });
    assert.equal(r.markers.length, withGiver.length);
    assert.equal(r.unmarked.length, quests.length - withGiver.length);
    assert.ok(r.unmarked.every((u) => u.reason === "no-giver-npc"));
    assert.ok(r.markers.every((m) => m.position === null
      && m.positionReason === "no-npc-position"));
    assert.equal(r.turnInMarked, false);
  });
  it("accepted/completed unmarks; position only from registry", () => {
    const quests = [
      { id: "TEST-q1", title: "TEST One", giver_npc_id: "TEST-npc-1" },
      { id: "TEST-q2", title: "TEST Two", giver_npc_id: "TEST-npc-2" },
      { id: "TEST-q3", title: "TEST Three", giver_npc_id: null } ];
    const r = deriveGiverMarkers({ quests,
      playerStatus: { "TEST-q1": "active" },
      npcPositions: { "TEST-npc-2": { x: 10, z: 20, worldId: "TEST-world" } } });
    assert.equal(r.markers.length, 1);
    assert.deepEqual([r.markers[0].questId, r.markers[0].marker,
      r.markers[0].position.x], ["TEST-q2", "available", 10]);
    assert.deepEqual(r.unmarked.map((u) => u.reason),
      ["quest-active", "no-giver-npc"]);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestGiverMarkers, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.giverMarkers': false/);
  });
});
