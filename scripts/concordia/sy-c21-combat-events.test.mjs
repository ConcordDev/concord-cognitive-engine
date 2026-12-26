import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createCombatEventConsumer } from "../../server/lib/concordia-combat-events.js";
describe("SY-C21 consume combat:hit/kill + npc:attack", () => {
  it("validates real shapes, dedupes by eventId and derived key, ack not applied", () => {
    const c = createCombatEventConsumer();
    const hit = { eventId: "e1", attackerId: "a", victimId: "v", damage: 12 };
    const first = c.consume("combat:hit", hit, 1000, "a");
    assert.equal(first.ok, true); assert.equal(first.duplicate, false);
    assert.equal(first.ack.applied, false); // P0-14: recorded, not applied
    const replay = c.consume("combat:hit", hit, 2000, "a");
    assert.equal(replay.duplicate, true);
    assert.equal(replay.ack.recordedAtMs, 1000); // original ack stands
    // derived-key dedupe when no eventId
    const noId = { attackerId: "a", victimId: "v", damage: 5, ts: "t1" };
    assert.equal(c.consume("combat:hit", noId, 0, "a").duplicate, false);
    assert.equal(c.consume("combat:hit", noId, 0, "a").duplicate, true);
    assert.equal(c.consume("combat:hit", {...noId, ts: "t2"}, 0, "a").duplicate, false);
    assert.equal(c.consume("combat:kill", { victimId: "v", killerId: "spoof" }, 0, "a").ack.killerId, "a");
    assert.equal(c.consume("npc:attack", { npcId: "n1", targetId: "spoof" }, 0, "a", { validateNpcId: (id) => id === "n1" }).ack.npcId, "n1");
    assert.equal(c.acks().length, 5);
  });
  it("rejects unconsumed kinds, missing fields, invalid damage", () => {
    const c = createCombatEventConsumer();
    assert.equal(c.consume("chat:message", {}).reason, "unconsumed-event");
    assert.equal(c.consume("combat:hit", { attackerId: "a" }, 0, "a").reason, "missing-field");
    assert.equal(c.consume("combat:hit", {attackerId:"a",victimId:"v",damage:-1}, 0, "a").reason,"invalid-damage");
    assert.equal(c.consume("npc:attack", {}).reason, "missing-field");
    assert.match(read("server/lib/event-shapes.js"),
      /"combat:hit":\s+\{ required: \["attackerId", "victimId", "damage"\]/);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatEventConsumer, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.eventConsumer': false/);
  });
});
