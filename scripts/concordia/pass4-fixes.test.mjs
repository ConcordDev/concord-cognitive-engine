// Concordia Pass 4 pin: RE-AUDIT-3 small send-back fixes, executed.
// Combat ack: client-shaped payload through real dispatch must record
// ok + ack.applied:false (P0-14); flag-off must refuse flag_off and
// the client call site is master-gated (sends nothing flag-off).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { concordiaSystemCatalog, dispatchConcordiaSystem }
  from "../../server/lib/concordia-integration-index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const S = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/";

test("combat ack: client sends consumed combat:hit, executed ok applied:false", async () => {
  const consumers = read(S + "Aura/ConcordiaSystemConsumers.cs");
  const player = read(S + "ConcordiaPlayer.cs");
  // Client shape: consumed kind + required fields from real strike.
  assert.match(consumers, /"combat-events", "consume"[\s\S]{0,400}kind\\":\\"combat:hit/);
  assert.match(consumers, /attackerId/);
  assert.match(consumers, /victimId/);
  assert.match(consumers, /damage/);
  assert.doesNotMatch(consumers, /kind\\":\\"npc:attack:ack/);
  // Call site passes real damage + identity, master-gated.
  assert.match(player, /MasterOn[\s\S]{0,300}CombatStrike\(/);
  assert.match(player, /CombatStrike\([\s\S]{0,200}dmg/);
  // Executed: exact client-shaped payload through dispatch.
  const entry = concordiaSystemCatalog().find((s) => s.id === "combat-events");
  assert.ok(entry);
  const base = { db: null, userId: "TEST-u1", worldId: "concordia-hub",
    system: "combat-events", action: "consume", requireMasterFlag: true,
    input: { kind: "combat:hit", payload: {
      eventId: "TEST-swing-1", attackerId: "TEST-u1",
      victimId: "training-dummy", damage: 14, swingId: "TEST-swing-1",
      accepted: true } } };
  const on = await dispatchConcordiaSystem({ ...base,
    flags: { "cf.net.systemClient": true, [entry.flag]: true } });
  assert.equal(on.ok, true, JSON.stringify(on).slice(0, 300));
  assert.equal(on.ack?.applied, false);
  assert.match(String(on.ack?.note || ""), /P0-14/);
  // Flag-off: master off refuses flag_off (client also sends nothing:
  // MasterOn gate at call site asserted above).
  const off = await dispatchConcordiaSystem({ ...base,
    flags: { [entry.flag]: true } });
  assert.equal(off.ok, false);
  assert.equal(off.reason, "flag_off");
  assert.equal(off.flag, "cf.net.systemClient");
  // Old unconsumed kind still refuses by name (contract unchanged).
  const old = await dispatchConcordiaSystem({ ...base,
    input: { kind: "npc:attack:ack", payload: { swingId: "x" } },
    flags: { "cf.net.systemClient": true, [entry.flag]: true } });
  assert.equal(old.ok, false);
  assert.equal(old.reason, "unconsumed-event");
});

test("TrackQuest entry shape: objectives entry executed, questId-only honest", async () => {
  const hud = read(S + "ConcordiaHUD.cs");
  const panel = read(S + "Aura/ConcordiaSystemPanel.cs");
  const hub = read(S + "HubObjectives.cs");
  const consumers = read(S + "Aura/ConcordiaSystemConsumers.cs");
  assert.match(hub, /TrackerEntryJson\(\)/);
  assert.match(hub, /objectivesKnown/);
  assert.match(hud, /TrackQuest\(\s*active\.TrackerEntryJson\(\)/);
  assert.match(panel, /TrackerEntryJson|objectivesKnown/);
  assert.match(consumers, /no-objectives-recorded[\s\S]{0,300}no objectives recorded/);
  const entry = concordiaSystemCatalog().find((s) => s.id === "quest-tracker");
  const base = { db: null, userId: "TEST-u1", worldId: "concordia-hub",
    system: "quest-tracker", action: "track", requireMasterFlag: true,
    flags: { "cf.net.systemClient": true, [entry.flag]: true } };
  const full = await dispatchConcordiaSystem({ ...base, input: {
    entry: { questId: "TEST-q1", objectivesKnown: true, objectives: [
      { id: "o1", type: "talk_to", target: "TEST-npc",
        description: "Talk to TEST-npc", current: 0, required: 1,
        done: false }] },
    playerPos: { x: 0, z: 0 } } });
  assert.equal(full.ok, true, JSON.stringify(full).slice(0, 300));
  assert.match(String(full.line), /Talk to TEST-npc 0\/1/);
  const bare = await dispatchConcordiaSystem({ ...base, input: {
    entry: { questId: "TEST-q1", objectivesKnown: false },
    playerPos: { x: 0, z: 0 } } });
  assert.equal(bare.ok, true);
  assert.equal(bare.line, "no-objectives-recorded");
});

test("vendor Buy escaping + cursor relock guard + ClassifyRest label", () => {
  const vendor = read(S + "Aura/VendorPanel.cs");
  assert.match(vendor, /Uri\.EscapeDataString\(npcId\)/);
  assert.match(vendor, /ConcordiaSystemClient\.Escape\(itemId\)/);
  assert.doesNotMatch(vendor, /"\/api\/npc-shop\/" \+ npcId/);
  const hud = read(S + "ConcordiaHUD.cs");
  assert.match(hud, /_relockCursorWhenFree/);
  assert.match(hud, /_relockCursorWhenFree && player && !player\.Busy/);
  const inv = read("docs/concordia/CLIENT-ADOPTION-INVENTORY.csv");
  const row = inv.split("\n").find((l) => l.startsWith("SY-G05,"));
  assert.ok(row, "SY-G05 inventory row");
  assert.match(row, /conditional-on-restRetry/);
  const rest = read(S + "Aura/Net/ConcordRest.cs");
  assert.match(rest, /conditional-on-restRetry/);
});
