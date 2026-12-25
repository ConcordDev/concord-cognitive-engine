// Concordia integration Phase 1 pin: every Phase-1 wire system is reachable
// through the real consumer dispatch (flag-off refuses, flag-on executes
// real module behaviour on TEST input derived from the per-ticket pins),
// at least combat+gear/quest+creative/mature through the real gateway
// websocket concordia:system path, and the C# Phase-1 composition covers
// all 62 inventory classes with behaviour-invoking probes (structural;
// EditMode/runner proof is proof-blocked-editor/runner, not claimed here).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Database, serverDep } from "./test-deps.mjs";
import {
  concordiaSystemCatalog, dispatchConcordiaSystem,
} from "../../server/lib/concordia-integration-index.js";
import { mountGodotGateway } from "../../server/lib/godot-gateway.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const AURA = path.join(ROOT,
  "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Aura");

// TEST db, migration-068 quest shapes (from ad-a02/ad-a05 pins).
function testDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE player_quests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      quest_id TEXT NOT NULL, world_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', completed_at INTEGER,
      rewarded_at INTEGER, accepted_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(user_id, world_id, quest_id));
    CREATE TABLE quest_objectives (id TEXT PRIMARY KEY, quest_id TEXT NOT NULL,
      type TEXT NOT NULL, target TEXT NOT NULL, required_count INTEGER DEFAULT 1,
      description TEXT, order_index INTEGER DEFAULT 0);
    CREATE TABLE player_quest_progress (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      world_id TEXT NOT NULL, quest_id TEXT NOT NULL, objective_id TEXT NOT NULL,
      current_count INTEGER DEFAULT 0, completed_at INTEGER,
      UNIQUE(user_id, world_id, quest_id, objective_id));
    CREATE TABLE world_quests (id TEXT PRIMARY KEY, world_id TEXT,
      giver_npc_id TEXT, title TEXT, description TEXT,
      objectives_json TEXT, reward_json TEXT, status TEXT);
    CREATE TABLE player_inventory (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      item_type TEXT NOT NULL DEFAULT 'material', item_id TEXT NOT NULL,
      item_name TEXT NOT NULL DEFAULT '', quantity INTEGER NOT NULL DEFAULT 1,
      quality INTEGER NOT NULL DEFAULT 50,
      acquired_at INTEGER NOT NULL DEFAULT (unixepoch()));`);
  db.prepare(`INSERT INTO world_quests (id, world_id, giver_npc_id, title, description)
    VALUES ('TEST-q1', 'TEST-world', 'TEST-npc', 'TEST Quest', 'TEST desc')`).run();
  db.prepare(`INSERT INTO player_quests (id, user_id, quest_id, world_id, status)
    VALUES ('TEST-pq1', 'TEST-user', 'TEST-q1', 'TEST-world', 'active')`).run();
  db.prepare(`INSERT INTO quest_objectives (id, quest_id, type, target, required_count, description, order_index)
    VALUES ('TEST-o1', 'TEST-q1', 'reach_location', 'TEST-place', 2, 'Reach TEST place', 0)`).run();
  return db;
}

const part = (slot, extra = {}) => ({ partId: "p-" + slot, slot,
  caliberId: "cal-1", actionId: "act-1", condition: 1, ...extra });
const comp = (slot, extra = {}) => ({ componentId: "c-" + slot, slot,
  condition: 1, compatibilityTags: ["arcane"], ...extra });

// id -> { flag (verified vs hello/headers), user?, mature?, steps }
const CASES = {
  "swing-registry": { flag: "cf.combat.oneHitPerSwing", steps: [
    ["begin", { swingId: "s1", nowMs: 1000 }],
    ["hit", { swingId: "s1", targetId: "t1", nowMs: 1100 }]] },
  "aim-assist": { flag: "cf.combat.aimAssist", steps: [
    ["correction", { offsetDeg: 6, distanceM: 10 }]] },
  "archetypes": { flag: "cf.combat.archetypes", steps: [
    ["registry", { rows: [
      { id: "n1", archetype: "wolf", hp: 50, maxHp: 50, level: 3 },
      { id: "n2", archetype: "wolf" }], lookup: "wolf" }]] },
  "attack-tokens": { flag: "cf.combat.attackTokens", steps: [
    ["request", { targetId: "boss", attackerId: "npc1", nowMs: 0 }]] },
  "block-arc": { flag: "cf.combat.blockArc", steps: [
    ["resolve", { blocking: true, facingDeg: 0, attackerBearingDeg: 30, damage: 100 }]] },
  "combat-events": { flag: "cf.combat.eventConsumer", steps: [
    ["consume", { kind: "combat:hit", nowMs: 0, payload:
      { eventId: "e1", attackerId: "a", victimId: "v", damage: 10 } }]] },
  "damage-numbers": { flag: "cf.hud.damageNumbers", steps: [
    ["aggregate", { events: [
      { victimId: "v", damage: 10, tsMs: 0 },
      { victimId: "v", damage: 5, tsMs: 100, isCrit: true }] }]] },
  "hitstop": { flag: "cf.feel.hitstop", steps: [
    ["derive", { severity: "rocked" }]] },
  "lock-on": { flag: "cf.combat.lockOn", steps: [
    ["acquire", { nowMs: 0, candidates: [
      { id: "near", distanceM: 10, angleDeg: 40, alive: true, hostile: true },
      { id: "center", distanceM: 30, angleDeg: 0, alive: true, hostile: true }] }]] },
  "parry": { flag: "cf.combat.parry", steps: [
    ["judge", { parryEventId: "p1", attackerId: "npc1", parryAtMs: 9900, impactAtMs: 10000 }],
    ["consume", { tokenId: "riposte:p1", nowMs: 10100 }]] },
  "peril-counter": { flag: "cf.combat.perilCounters", steps: [
    ["judge", { attack: { heavy: true, weapon: "spear" },
      defenseAction: "dodge", defenseStartMs: 9700, impactAtMs: 10000 }]] },
  "poise": { flag: "cf.combat.poise", steps: [
    ["hit", { targetId: "boss", poiseDamage: 5, nowMs: 1000, actor: {} }]] },
  "weapon-switch": { flag: "cf.combat.weaponSwitch", steps: [
    ["begin", { slot: "right", itemId: "w1", nowMs: 0, inventory:
      [{ id: "w1", weapon_class: "sword", handedness: "either" }] }],
    ["tick", { nowMs: 1000 }]] },
  "cooking": { flag: "cf.gear.cooking", steps: [
    ["plan", { recipe: { id: "TEST-stew", title: "TEST Stew", data: {
        output_type: "consumable", output_item: "TEST-stew-dish",
        shelfLifeHours: 48,
        resource_requirements: [{ resource_id: "herb", quantity: 2 }],
        effects: [{ effect_id: "stamina_regen", magnitude: 1.5, durationMs: 300000 }] } },
      inventoryRows: [{ item_id: "herb", quantity: 2 }] }]] },
  "equipment-slots": { flag: "cf.gear.equipmentSlots", steps: [
    ["validate", { slot: "main_hand", equipped: {}, row:
      { id: "w1", weapon_class: "sword", handedness: "either" } }]] },
  "gathering-nodes": { flag: "cf.gear.gatheringNodes", steps: [
    ["gather", { tool: "axe", amount: 3, nowSec: 1000,
      playerPos: { x: 1, z: 1 }, node: { id: "n1", world_id: "fantasy",
        node_type: "tree", resource_id: "wood", x: 0, y: 0, z: 0,
        quantity_remaining: 10, max_quantity: 10, respawn_hours: 24,
        is_depleted: 0, respawn_at: null } }]] },
  "inventory-sync": { flag: "cf.gear.inventorySync", steps: [
    ["save", { rows: [{ item_id: "herb", quantity: 2 }] }],
    ["load", {}]] },
  "item-tooltip": { flag: "cf.gear.tooltips", steps: [
    ["build", { row: { item_id: "sword1", item_name: "TEST Sword",
      item_type: "weapon", quality: 80, weapon_class: "sword",
      handedness: "either", affixes: [{ id: "a1", slot: "prefix",
        stat: "damage", value: 5, label: "Sharp", tier: 1 }] } }]] },
  "loot-drops": { flag: "cf.loot.drops", steps: [
    // clientDrops in the payload must be stripped by the adapter: the
    // module refuses client rolls, so ok:true proves it never forwarded.
    ["roll", { speciesId: "deer", deathId: "hostile:TEST",
      clientDrops: [{ item_id: "fake" }], rolledBy: "client" }]] },
  "loot-identity": { flag: "cf.loot.identity", steps: [
    ["map", { spawnKey: "TEST-spawn-1", archetype: "wolf" }]] },
  "loot-pickup": { flag: "cf.loot.pickup", steps: [
    ["register", { dropId: "d1", deathId: "hostile:TEST", item_id: "herb",
      quantity: 2, x: 0, z: 0, ownerId: null, nowMs: 0 }],
    ["claim", { dropId: "d1", claimId: "c1", nowMs: 1000,
      playerPos: { x: 1, z: 0 }, inventory: { rows: [], maxSlots: 24 } }]] },
  "rest-retry": { flag: "cf.net.restRetry", steps: [
    ["classify", { result: { ok: false, status: 503, reason: "unreachable" },
      attempt: 1, method: "GET" }]] },
  "quest-authority-unify": { flag: "cf.quest.authority", steps: [
    ["route", { action: "complete-legacy" }]] },
  "quest-givers": { flag: "cf.quest.giverMarkers", steps: [
    ["markers", { quests: [{ id: "q1", giver_npc_id: "npc1", title: "TEST" }],
      playerStatus: {}, npcPositions: { npc1: { x: 1, y: 0, z: 2 } } }]] },
  "quest-journal": { flag: "cf.quest.journal", user: "TEST-user", steps: [
    ["journal", {}]] },
  "quest-sync": { flag: "cf.quest.sync", user: "TEST-user", steps: [
    ["report", { questId: "TEST-q1", type: "reach_location",
      target: "TEST-place", reportId: "TEST-r1", now: 100000 }]] },
  "quest-tracker": { flag: "cf.quest.tracker", steps: [
    ["track", { entry: { questId: "q1", objectivesKnown: true, objectives: [
        { id: "o1", type: "reach_location", target: "place1",
          description: "Reach place", current: 0, required: 1, done: false }] },
      positions: { place1: { x: 3, y: 0, z: 4 } },
      playerPos: { x: 0, z: 0 } }]] },
  "observe-objective": { flag: "cf.quest.observeObjective", steps: [
    ["validate", { quest: { objectives: [
        { id: "o1", type: "observe", target: "shrine", required_count: 1 }] },
      target: "shrine", playerPos: { x: 0, y: 0, z: 0 },
      targetPos: { x: 3, y: 0, z: 4 }, nowMs: 100000 }]] },
  "relic-anyof-travel": { flag: "cf.quest.relicAnyOfTravel", steps: [
    ["anyOf", { objective: { type: "any_of", branches: [
        { type: "kill", target: "wolf", required_count: 2 },
        { type: "gather", target: "herb", required_count: 3 }] },
      progress: { "gather:herb": 3 } }],
    ["travel", { objective: { type: "travel", target: "TEST-world" },
      positionSamples: [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 4 }] }]] },
  "content-packs": { flag: "cf.core.contentPacks", steps: [
    ["register", { manifest: { id: "gameplaycore/combat", version: 1,
        files: ["Combat/a.txt"] }, existingFiles: ["Combat/a.txt"] }]] },
  "death-respawn": { flag: "cf.mature.deathRespawn", mature: true, steps: [
    ["claim", { cause: "combat", nowMs: 0 }],
    ["confirm", { cause: "combat", serverHp: 0, nowMs: 1000,
      killer: { id: "k1" }, player: { id: "TEST-death-respawn",
        worldId: "tunya", x: 1, y: 2, z: 3, xp: 1000,
        faction: "watch", factionRep: { watch: 50 } } }]] },
  "firearms": { flag: "cf.combat.firearms", steps: [
    ["create", { design: { designId: "f1",
      label: "non-physics Concordia design", licence: "creator-owned",
      stats: { damage: 20, magazineCapacity: 2, reloadTime: 1.5 } } }],
    ["loadReload", { designId: "f1", rounds: 3, nowMs: 0, finishAtMs: 1500 }],
    ["fire", { designId: "f1", nowMs: 2000,
      origin: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 },
      targets: [{ id: "near", alive: true,
        position: { x: 5, y: 0, z: 0 }, radius: 1 }] }]] },
  "gunsmithing-bench": { flag: "cf.creative.gunsmithingBench", steps: [
    ["assemble", { designId: "g1", licence: "creator-owned", selection: {
      Receiver: part("Receiver", { contribution:
        { damage: 8, magazineCapacity: 6, reloadTime: 2 } }),
      Barrel: part("Barrel", { contribution: { damage: 12 } }),
      ChamberCaliber: part("ChamberCaliber"),
      Action: part("Action"), Magazine: part("Magazine") } }]] },
  "ragdoll": { flag: "cf.mature.ragdolls", mature: true, steps: [
    ["impulse", { impulse: 10, direction: { x: 3, y: 0, z: 4 } }],
    ["gate", { entityId: "e1", account: { adult_attested: true },
      stored: { gore: "reduced" } }]] },
  "retire-defense-evaluator": { flag: "cf.combat.unifiedDefense", steps: [
    ["map", { outcome: "PerfectGuarded" }]] },
  "spellcrafting-desk": { flag: "cf.creative.spellcraftingDesk", steps: [
    ["assemble", { designId: "sp1", licence: "creator-owned",
      costRow: { resource_bar: "mana", bar_cost: 10 }, selection: {
        Source: comp("Source", { contribution: { potency: 10 } }),
        Form: comp("Form"), Delivery: comp("Delivery") } }]] },
  "weapon-trails": { flag: "cf.combat.weaponTrails", steps: [
    ["derive", { nowMs: 1000, samples: [
      { tip: { x: 0, y: 1, z: 0 }, base: { x: 0, y: 0, z: 0 }, atMs: 900 },
      { tip: { x: 1, y: 1, z: 0 }, base: { x: 1, y: 0, z: 0 }, atMs: 1000 }] }]] },
};

test("catalog covers exactly the 37 Phase-1 wire systems with verified flags", () => {
  // Later phases register alongside Phase 1; scope to the phase subset.
  const catalog = concordiaSystemCatalog().filter((s) => s.phase === 1);
  assert.equal(catalog.length, 37);
  assert.deepEqual(catalog.map((s) => s.id).sort(),
    Object.keys(CASES).sort());
  for (const s of catalog) {
    assert.equal(s.phase, 1, s.id);
    assert.equal(s.flag, CASES[s.id].flag, `${s.id} flag`);
    assert.ok(s.ticket, s.id);
    assert.ok(s.actions.length >= 1, s.id);
  }
});

test("every system flag-off dispatch refuses flag_off", async () => {
  for (const s of concordiaSystemCatalog().filter((x) => x.phase === 1)) {
    const res = await dispatchConcordiaSystem({
      userId: "TEST-flag-off", worldId: "TEST-world",
      system: s.id, action: s.actions[0], input: {}, flags: {} });
    assert.equal(res.ok, false, s.id);
    assert.equal(res.reason, "flag_off", s.id);
    assert.equal(res.flag, s.flag, s.id);
  }
});

test("every system flag-on representative operation executes real behaviour", async () => {
  const db = testDb();
  try {
    for (const [id, c] of Object.entries(CASES)) {
      const flags = { [c.flag]: true, ...(c.mature ? { "cf.mature": true } : {}) };
      let last = null;
      for (const [action, input] of c.steps) {
        last = await dispatchConcordiaSystem({
          db, userId: c.user ?? `TEST-${id}`, worldId: "TEST-world",
          system: id, action, input, flags });
        assert.notEqual(last.reason, "unknown_system", `${id}.${action}`);
        assert.notEqual(last.reason, "unknown_action", `${id}.${action}`);
        assert.notEqual(last.reason, "flag_off", `${id}.${action}`);
        assert.notEqual(last.reason, "system_failed",
          `${id}.${action}: ${last.error ?? ""}`);
        assert.equal(last.ok, true,
          `${id}.${action} expected ok, got ${JSON.stringify(last)}`);
      }
      assert.ok(last, id);
    }
  } finally { db.close(); }
});

test("honest refusals: mature gate, missing db, duplicate hit, unconfirmed respawn, Creative label", async () => {
  // Mature systems refuse without cf.mature even when their own flag is on.
  for (const [id, action] of [["death-respawn", "claim"], ["ragdoll", "gate"]]) {
    const res = await dispatchConcordiaSystem({
      userId: "TEST-mature-off", worldId: "TEST-world", system: id, action,
      input: { entityId: "e1" }, flags: { [CASES[id].flag]: true } });
    assert.equal(res.ok, false, id);
    assert.equal(res.reason, "mature_gate_off", id);
  }
  // DB systems refuse honestly with no db in ctx.
  for (const [id, action, input] of [
    ["quest-journal", "journal", {}],
    ["quest-sync", "report", { questId: "q", type: "reach_location", target: "p" }],
    ["inventory-sync", "load", {}],
  ]) {
    const res = await dispatchConcordiaSystem({
      db: null, userId: "TEST-nodb", worldId: "TEST-world",
      system: id, action, input, flags: { [CASES[id].flag]: true } });
    assert.equal(res.ok, false, id);
    assert.equal(res.reason, "db_unavailable", id);
  }
  // One hit per swing: duplicate is a named refusal, not double-counted.
  const flags = { "cf.combat.oneHitPerSwing": true };
  const base = { userId: "TEST-dup", worldId: "TEST-world",
    system: "swing-registry", flags };
  await dispatchConcordiaSystem({ ...base, action: "begin",
    input: { swingId: "s9", nowMs: 0 } });
  const first = await dispatchConcordiaSystem({ ...base, action: "hit",
    input: { swingId: "s9", targetId: "t1", nowMs: 10 } });
  const dup = await dispatchConcordiaSystem({ ...base, action: "hit",
    input: { swingId: "s9", targetId: "t1", nowMs: 20 } });
  assert.equal(first.ok, true);
  assert.equal(dup.ok, false); assert.equal(dup.reason, "duplicate-hit");
  // Respawn never invents state: refused before server confirmation.
  const respawn = await dispatchConcordiaSystem({
    userId: "TEST-no-death", worldId: "TEST-world",
    system: "death-respawn", action: "respawn", input: {},
    flags: { "cf.mature.deathRespawn": true, "cf.mature": true } });
  assert.equal(respawn.ok, false);
  assert.equal(respawn.reason, "not-confirmed-dead");
  // Creative outputs keep the non-physics label; unlabelled design refused.
  const unlabelled = await dispatchConcordiaSystem({
    userId: "TEST-creative", worldId: "TEST-world", system: "firearms",
    action: "create", flags: { "cf.combat.firearms": true },
    input: { design: { designId: "x", label: "gun", licence: "creator-owned" } } });
  assert.equal(unlabelled.ok, false);
  const bench = await dispatchConcordiaSystem({
    userId: "TEST-creative", worldId: "TEST-world",
    system: "gunsmithing-bench", action: "panel", input: { parts: [] },
    flags: { "cf.creative.gunsmithingBench": true } });
  assert.equal(bench.ok, true);
  assert.match(bench.label, /non-physics/);
  assert.equal(bench.empty, true); // honest empty, no fabricated parts
});

test("gateway websocket concordia:system path: combat + gear/quest + creative/mature", async () => {
  const { WebSocket } = serverDep("ws");
  const helloFlags = {
    "cf.net.systemClient": true, // Pass 3 master gate (gateway-enforced)
    "cf.combat.parry": true, "cf.gear.equipmentSlots": true,
    "cf.creative.gunsmithingBench": true,
    "cf.mature.ragdolls": true, "cf.mature": true };
  const server = http.createServer();
  const gateway = mountGodotGateway(server, {
    verifyToken: (t) => (t === "good" ? { userId: "TEST-gateway" } : null),
    getUser: (id) => ({ id, username: "tester" }),
    getHelloFlags: () => helloFlags,
    db: null,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/godot-ws`);
  const frames = [];
  ws.on("message", (raw) => frames.push(JSON.parse(raw.toString())));
  const waitFor = async (requestId) => {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const f = frames.find((x) => x.evt === "concordia:system:result"
        && x.data.requestId === requestId);
      if (f) return f.data;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timeout ${requestId}: ${JSON.stringify(frames)}`);
  };
  try {
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } }));
    const calls = [
      ["gw-combat", "parry", "judge",
        { parryEventId: "gw1", attackerId: "npc1", parryAtMs: 9900, impactAtMs: 10000 }],
      ["gw-gear", "equipment-slots", "validate",
        { slot: "chest", row: { id: "armor1" }, equipped: {} }],
      ["gw-creative", "gunsmithing-bench", "assemble",
        { designId: "gw-g1", licence: "creator-owned", selection: {
          Receiver: part("Receiver"), Barrel: part("Barrel"),
          ChamberCaliber: part("ChamberCaliber"), Action: part("Action"),
          Magazine: part("Magazine") } }],
      ["gw-mature", "ragdoll", "gate",
        { entityId: "e1", account: { adult_attested: true },
          stored: { gore: "off" } }],
    ];
    for (const [requestId, system, action, input] of calls) {
      ws.send(JSON.stringify({ evt: "concordia:system", data: {
        system, action, worldId: "TEST-world", input, requestId } }));
      const res = await waitFor(requestId);
      assert.equal(res.ok, true, `${system}: ${JSON.stringify(res)}`);
      assert.equal(res.system, system);
      if (system === "gunsmithing-bench") assert.match(res.label, /non-physics/);
      if (system === "ragdoll") {
        // Gore stored off = death-anim fallback even with flags on.
        assert.equal(res.allowed, false);
        assert.equal(res.presentation, "death-anim");
      }
    }
    // Flag-off through the gateway refuses too (legacy path untouched).
    ws.send(JSON.stringify({ evt: "concordia:system", data: {
      system: "lock-on", action: "acquire", worldId: "TEST-world",
      input: { candidates: [] }, requestId: "gw-flag-off" } }));
    const off = await waitFor("gw-flag-off");
    assert.equal(off.ok, false); assert.equal(off.reason, "flag_off");
  } finally {
    ws.close(); gateway.close();
    await new Promise((r) => server.close(r));
  }
});

test("structural: phase1 module imports exactly the 37 wire modules, no circular deps, library rows excluded", () => {
  const src = fs.readFileSync(
    path.join(ROOT, "server/lib/concordia-integration-phase1.js"), "utf8");
  const imports = [...src.matchAll(/from "\.\/(concordia-[a-z0-9-]+)\.js"/g)]
    .map((m) => m[1]).filter((n) => n !== "concordia-system-consumer");
  assert.equal(imports.length, 37, imports.join(","));
  assert.equal(new Set(imports).size, 37);
  assert.ok(!imports.includes("concordia-anim-validation"));
  assert.ok(!imports.includes("concordia-tunya-slice-verify"));
  assert.doesNotMatch(src, /^import[^\n]*(unity-bridge|domains\/|gateway)/m);
  assert.equal((src.match(/^reg\(/gm) || []).length, 37);
});

test("structural C#: all 62 Phase-1 classes described, probes invoke behaviour, flags exist", () => {
  const comp = fs.readFileSync(
    path.join(AURA, "ConcordiaAuraComposition.Phase1.cs"), "utf8");
  const flagsSrc = fs.readFileSync(
    path.join(AURA, "ConcordiaFlags.cs"), "utf8");
  assert.match(comp, /static partial void AddPhase1\(List<Descriptor> systems\)/);
  const classes = ["StorefrontPanel","VendorPanel","ActionClipSync","DayNightClock","DeathPresentation","GuardParryPresentation","HeavyAttackPresentation","LightBudget","NpcJobClips","PerfBudget","StaggerPresentation","StaminaModel","SwingHitRegistry","UnifiedCombatTarget","WeaponClipSets","WeatherState","AimAssist","AttackTokens","BlockArc","CourtRefusal","EnemyArchetype","EnemyHealthBar","HitstopImpact","HostileId","LockOn","MatureSettings","ParryRiposte","PerilCounter","PlayerVitals","PoiseModel","ProjectileSim","SocialSafety","WeaponSwitch","Cooking","CraftPath","Defeat","DialoguePanel","EquipmentSlots","GatheringNodes","InventoryModel","InventorySync","ItemTooltip","QuestGivers","RestRetryPolicy","AnimValidation","ColorblindPalettes","CombatAudioMixer","ContentPacks","Corpses","CourtHubGoreGuard","CreativeBridge","DeathRespawn","GunsmithingBench","ObserveObjective","ProgressionSlot","Ragdoll","RelicAnyOfTravel","SkillSheetCounts","SpellcraftingDesk","TunyaSliceVerify","UnifiedDefense","WeaponTrails"];
  assert.equal(classes.length, 62);
  for (const name of classes) {
    assert.ok(comp.includes(`typeof(${name})`), `${name} descriptor missing`);
    // Probe invokes the class (method/const/property/constructor), not typeof-only:
    // the descriptor line must reference Name. or new Name beyond typeof(Name).
    const line = comp.split("\n").find((l) => l.includes(`typeof(${name})`));
    const beyondTypeof = line.replace(`typeof(${name})`, "");
    assert.ok(beyondTypeof.includes(`${name}.`)
      || beyondTypeof.includes(`new ${name}`),
      `${name} probe does not invoke behaviour: ${line}`);
  }
  assert.equal((comp.match(/systems\.Add\(D\(/g) || []).length, 62);
  assert.equal((comp.match(/, true\)\); \/\//g) || []).length, 2,
    "exactly 2 library descriptors");
  assert.equal((comp.match(/, false\)\); \/\//g) || []).length, 60,
    "exactly 60 wire descriptors");
  const flagConsts = [...comp.matchAll(/ConcordiaFlags\.(\w+)/g)]
    .map((m) => m[1]);
  assert.ok(flagConsts.length >= 62);
  for (const c of new Set(flagConsts))
    assert.ok(flagsSrc.includes(`const string ${c} =`),
      `ConcordiaFlags.${c} does not exist`);
  // Ragdoll descriptor uses the ragdolls flag, not bare cf.mature.
  assert.match(comp, /ConcordiaFlags\.MatureRagdolls, typeof\(Ragdoll\)/);
});
