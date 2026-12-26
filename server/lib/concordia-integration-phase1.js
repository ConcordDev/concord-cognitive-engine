// server/lib/concordia-integration-phase1.js
//
// Concordia integration Phase 1 (B4-B7 combat/gear/quest/creative/mature):
// explicit adapters registering every Phase-1 wire module with the shared
// concordia:system consumer (concordia-system-consumer.js). Each operation
// executes real module behaviour on validated input; stateful factories are
// held in ctx.state (per system/user/world, forgotten on disconnect).
// Flags verified against unity-bridge CONCORDIA_HELLO_FLAGS + module headers
// (inventory corrections: quest-sync=cf.quest.sync, ragdoll=cf.mature.ragdolls,
// observe-objective=cf.quest.observeObjective). Library-by-design rows
// (concordia-anim-validation, concordia-tunya-slice-verify) are NOT registered:
// offline CI/runner tools, no runtime player path.
// Money off / CC record-only (consumer guard), gore default off: mature
// systems additionally require cf.mature. Creative outputs keep their
// non-physics label from the modules. This file must not import
// unity-bridge/domains/gateway (circular); gateway+domain import the index.
import { registerConcordiaSystem } from "./concordia-system-consumer.js";
import { SwingHitRegistry } from "./concordia-swing-registry.js";
import { aimCorrection } from "./concordia-aim-assist.js";
import { buildArchetypeRegistry, getArchetype } from "./concordia-archetypes.js";
import { createTokenPool } from "./concordia-attack-tokens.js";
import { resolveBlock, bearingDeg } from "./concordia-block-arc.js";
import { createCombatEventConsumer } from "./concordia-combat-events.js";
import { aggregateDamageNumbers } from "./concordia-damage-numbers.js";
import { deriveHitstop } from "./concordia-hitstop.js";
import { createLockState, acquireLock, tickLock, releaseLock } from "./concordia-lock-on.js";
import { createParryState, judgeParry, consumeRiposte } from "./concordia-parry.js";
import { judgePerilCounter } from "./concordia-peril-counter.js";
import { createPoiseState, applyPoiseHit, poiseFraction } from "./concordia-poise.js";
import { createSwitchState, beginSwitch, tickSwitch, cancelSwitch } from "./concordia-weapon-switch.js";
import { listCookingRecipes, planCook } from "./concordia-cooking.js";
import { validateEquip } from "./concordia-equipment-slots.js";
import { createNodeRegistry, gatherStep, nodeState } from "./concordia-gathering-nodes.js";
import { diffInventory, createSyncState, applyDelta, saveSnapshot, loadSnapshot } from "./concordia-inventory-sync.js";
import { buildTooltip } from "./concordia-item-tooltip.js";
import { rollServerLoot } from "./concordia-loot-drops.js";
import { mapCreatureKill } from "./concordia-loot-identity.js";
import { createDropRegistry, registerDrop, claimPickup } from "./concordia-loot-pickup.js";
import { classifyRetry, admitOffline } from "./concordia-rest-retry.js";
import { routeQuestAction, classifyQuestPaths } from "./concordia-quest-authority-unify.js";
import { deriveGiverMarkers } from "./concordia-quest-givers.js";
import { getJournal, journalLines } from "./concordia-quest-journal.js";
import { createQuestSync } from "./concordia-quest-sync.js";
import { buildTracker, trackerLine } from "./concordia-quest-tracker.js";
import { validateObserveReport } from "./concordia-observe-objective.js";
import { evaluateAnyOf, validateAnyOfReport, evaluateTravel, evaluateRelic } from "./concordia-relic-anyof-travel.js";
import { validatePackManifest, createPackRegistry, modulePacksFromListing } from "./concordia-content-packs.js";
import { createDeathFlow, claimDeath, confirmDeath, respawnPlayer, deathPresentation } from "./concordia-death-respawn.js";
import { createFirearm, loadReserve, startReload, finishReloadIfReady, fire } from "./concordia-firearms.js";
import { buildBenchPanel, validateRecipe, assembleDesign } from "./concordia-gunsmithing-bench.js";
import { ragdollGate, deriveImpulse, createRagdollState } from "./concordia-ragdoll.js";
import { mapLegacyOutcome, defenseRoute } from "./concordia-retire-defense-evaluator.js";
import { buildDeskPanel, validateSpellRecipe, assembleSpell } from "./concordia-spellcrafting-desk.js";
import { deriveTrail } from "./concordia-weapon-trails.js";

const bad = (field) => ({ ok: false, reason: "invalid_input", field });
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const nowOf = (ctx, input) => (Number.isFinite(input.nowMs) ? input.nowMs : ctx.now);
function stateful(ctx, key, factory) {
  if (!ctx.state.has(key)) ctx.state.set(key, factory());
  return ctx.state.get(key);
}
const needDb = (ctx) => (ctx.db ? null
  : { ok: false, reason: "db_unavailable",
      note: "this system reads/writes server tables; no db in dispatch ctx, refusing rather than inventing state" });
const matureGate = (ctx) => (ctx.flags?.["cf.mature"] === true ? null
  : { ok: false, reason: "mature_gate_off",
      note: "cf.mature must be on in addition to the system flag; gore defaults off (Q11 safest default)" });
function reg(id, ticket, flag, operations) {
  registerConcordiaSystem({ id, ticket, flag, phase: 1, operations });
}
const op = (run) => ({ run });

// ---- Combat (B4-B5) -------------------------------------------------------

reg("swing-registry", "SY-C02", "cf.combat.oneHitPerSwing", {
  begin: op((ctx, input) => {
    if (typeof input.swingId !== "string" || !input.swingId) return bad("swingId");
    const r = stateful(ctx, "registry", () => new SwingHitRegistry());
    return r.beginSwing(input.swingId, nowOf(ctx, input));
  }),
  hit: op((ctx, input) => {
    if (typeof input.swingId !== "string" || typeof input.targetId !== "string")
      {return bad("swingId/targetId");}
    const r = stateful(ctx, "registry", () => new SwingHitRegistry());
    const res = r.registerHit(input.swingId, input.targetId, nowOf(ctx, input));
    return { ok: res.accepted, ...res };
  }),
  end: op((ctx, input) => {
    const r = stateful(ctx, "registry", () => new SwingHitRegistry());
    return { ok: true, ended: r.endSwing(input.swingId), size: r.size };
  }),
});

reg("aim-assist", "SY-C13", "cf.combat.aimAssist", {
  correction: op((ctx, input) => {
    if (!Number.isFinite(input.offsetDeg) || !Number.isFinite(input.distanceM))
      {return bad("offsetDeg/distanceM");}
    return { ok: true, ...aimCorrection({
      offsetDeg: input.offsetDeg, distanceM: input.distanceM,
      settings: isObj(input.settings) ? input.settings : {} }) };
  }),
});

reg("archetypes", "SY-C22", "cf.combat.archetypes", {
  // Rows are caller-supplied real NPC/creature rows; stats only from rows.
  registry: op((ctx, input) => {
    if (!Array.isArray(input.rows)) return bad("rows");
    const registry = buildArchetypeRegistry(input.rows);
    const out = { ok: true, ...registry };
    if (typeof input.lookup === "string")
      {out.lookup = getArchetype(registry, input.lookup);}
    return out;
  }),
});

reg("attack-tokens", "SY-C23", "cf.combat.attackTokens", {
  request: op((ctx, input) => {
    if (!input.targetId || !input.attackerId) return bad("targetId/attackerId");
    return stateful(ctx, "pool", () => createTokenPool())
      .request({ targetId: input.targetId, attackerId: input.attackerId,
        nowMs: nowOf(ctx, input) });
  }),
  release: op((ctx, input) => {
    if (!input.targetId || !input.attackerId) return bad("targetId/attackerId");
    return stateful(ctx, "pool", () => createTokenPool())
      .release({ targetId: input.targetId, attackerId: input.attackerId,
        nowMs: nowOf(ctx, input) });
  }),
  snapshot: op((ctx, input) => {
    if (!input.targetId) return bad("targetId");
    return { ok: true, ...stateful(ctx, "pool", () => createTokenPool())
      .snapshot(input.targetId, nowOf(ctx, input)) };
  }),
});

reg("block-arc", "SY-C07", "cf.combat.blockArc", {
  resolve: op((ctx, input) => {
    if (!Number.isFinite(input.facingDeg) || !Number.isFinite(input.damage))
      {return bad("facingDeg/damage");}
    let attackerBearingDeg = input.attackerBearingDeg;
    if (!Number.isFinite(attackerBearingDeg)) {
      // Derive bearing from real positions when the caller supplies them.
      attackerBearingDeg = bearingDeg(input.defenderPos, input.attackerPos);
      if (attackerBearingDeg === null) return bad("attackerBearingDeg|positions");
    }
    return { ok: true, ...resolveBlock({
      blocking: input.blocking === true, facingDeg: input.facingDeg,
      attackerBearingDeg, damage: input.damage,
      poiseDamage: Number.isFinite(input.poiseDamage) ? input.poiseDamage : 0 }) };
  }),
});

reg("combat-events", "SY-C21", "cf.combat.eventConsumer", {
  // Ack is recorded, never applied (P0-14 divergence, Ramaj call) — the
  // module itself enforces that; this op cannot mutate hp/loot/state.
  consume: op((ctx, input) => {
    if (typeof input.kind !== "string" || !isObj(input.payload))
      {return bad("kind/payload");}
    // Pass 5/6: attacker/killer identity forced to authenticated
    // ctx.userId inside the consumer; payload attacker fields are
    // never recorded. npc:attack npcId is validated against the
    // known NPC registry (world_npcs row in the dispatch world);
    // no db / unknown row refuses named rather than recording a
    // claimed NPC identity. Ack applied:false always (P0-14).
    const validateNpcId = (npcId) => {
      if (!ctx.db) return { ok: false, reason: "db_unavailable" };
      try {
        const row = ctx.db.prepare(
          "SELECT id FROM world_npcs WHERE id = ?"
          + " AND (? IS NULL OR world_id = ?)")
          .get(npcId, ctx.worldId || null, ctx.worldId || null);
        return row ? { ok: true, npcId: row.id }
          : { ok: false, reason: "unknown-npc" };
      } catch { return { ok: false, reason: "db_unavailable" }; }
    };
    return stateful(ctx, "consumer", () => createCombatEventConsumer())
      .consume(input.kind, input.payload, nowOf(ctx, input), ctx.userId,
        { validateNpcId });
  }),
});

reg("damage-numbers", "SY-C15", "cf.hud.damageNumbers", {
  aggregate: op((ctx, input) => {
    if (!Array.isArray(input.events)) return bad("events");
    const numbers = aggregateDamageNumbers(input.events,
      { settings: isObj(input.settings) ? input.settings : {} });
    return { ok: true, numbers, count: numbers.length };
  }),
});

reg("hitstop", "SY-C11", "cf.feel.hitstop", {
  derive: op((ctx, input) => ({ ok: true, ...deriveHitstop({
    severity: typeof input.severity === "string" ? input.severity : "none",
    momentum: Number.isFinite(input.momentum) ? input.momentum : 0,
    killed: input.killed === true,
    reducedMotion: input.reducedMotion === true,
    cameraShake: Number.isFinite(input.cameraShake) ? input.cameraShake : 1 }) })),
});

reg("lock-on", "SY-C12", "cf.combat.lockOn", {
  acquire: op((ctx, input) => {
    if (!Array.isArray(input.candidates)) return bad("candidates");
    const state = stateful(ctx, "lock", () => createLockState());
    return acquireLock(state, { selfId: ctx.userId,
      candidates: input.candidates, nowMs: nowOf(ctx, input),
      excludeId: input.excludeId ?? null,
      friendlyFire: input.friendlyFire === true });
  }),
  tick: op((ctx, input) => {
    const state = stateful(ctx, "lock", () => createLockState());
    return { ok: true, ...tickLock(state,
      { candidate: isObj(input.candidate) ? input.candidate : null,
        nowMs: nowOf(ctx, input) }) };
  }),
  release: op((ctx) => releaseLock(stateful(ctx, "lock", () => createLockState()))),
});

reg("parry", "SY-C08", "cf.combat.parry", {
  judge: op((ctx, input) => {
    if (!input.parryEventId || !input.attackerId) return bad("parryEventId/attackerId");
    if (!Number.isFinite(input.parryAtMs) || !Number.isFinite(input.impactAtMs))
      {return bad("parryAtMs/impactAtMs");}
    // Defender is the authenticated user; payload cannot parry for someone else.
    return judgeParry(stateful(ctx, "parry", () => createParryState()), {
      parryEventId: input.parryEventId, defenderId: ctx.userId,
      attackerId: input.attackerId,
      parryAtMs: input.parryAtMs, impactAtMs: input.impactAtMs });
  }),
  consume: op((ctx, input) => {
    if (!input.tokenId) return bad("tokenId");
    return consumeRiposte(stateful(ctx, "parry", () => createParryState()),
      { tokenId: input.tokenId, defenderId: ctx.userId,
        nowMs: nowOf(ctx, input) });
  }),
});

reg("peril-counter", "SY-C09", "cf.combat.perilCounters", {
  judge: op((ctx, input) => {
    if (!isObj(input.attack) || typeof input.defenseAction !== "string")
      {return bad("attack/defenseAction");}
    if (!Number.isFinite(input.defenseStartMs) || !Number.isFinite(input.impactAtMs))
      {return bad("defenseStartMs/impactAtMs");}
    return judgePerilCounter({ attack: input.attack,
      defenseAction: input.defenseAction,
      defenseStartMs: input.defenseStartMs, impactAtMs: input.impactAtMs });
  }),
});

reg("poise", "SY-C10", "cf.combat.poise", {
  // Per-target accumulation held in ctx.state keyed by targetId; budget
  // derives from the actor row the caller supplies (combat-impact tuning).
  hit: op((ctx, input) => {
    if (!input.targetId || !Number.isFinite(input.poiseDamage))
      {return bad("targetId/poiseDamage");}
    const states = stateful(ctx, "targets", () => new Map());
    if (!states.has(input.targetId))
      {states.set(input.targetId,
        createPoiseState(isObj(input.actor) ? input.actor : {}));}
    const state = states.get(input.targetId);
    const res = applyPoiseHit(state,
      { poiseDamage: input.poiseDamage, nowMs: nowOf(ctx, input),
        offAxis: Number.isFinite(input.offAxis) ? input.offAxis : 0 });
    return { ...res, fraction: poiseFraction(state) };
  }),
});

reg("weapon-switch", "SY-C05", "cf.combat.weaponSwitch", {
  // inventory = owned player_inventory rows the caller proves; the module
  // refuses unowned/non-weapon rows. Equipped state persists in ctx.state.
  begin: op((ctx, input) => {
    if (typeof input.slot !== "string" || !Array.isArray(input.inventory))
      {return bad("slot/inventory");}
    const state = stateful(ctx, "switch",
      () => createSwitchState(isObj(input.equipped) ? input.equipped : {}));
    return beginSwitch(state, { slot: input.slot,
      itemId: input.itemId ?? null, inventory: input.inventory,
      nowMs: nowOf(ctx, input) });
  }),
  tick: op((ctx, input) => tickSwitch(
    stateful(ctx, "switch", () => createSwitchState()), nowOf(ctx, input))),
  cancel: op((ctx, input) => cancelSwitch(
    stateful(ctx, "switch", () => createSwitchState()),
    typeof input.reason === "string" ? input.reason : "interrupted")),
});

// ---- Gear + loot (B6) -----------------------------------------------------

reg("cooking", "SY-G14", "cf.gear.cooking", {
  list: op((ctx, input) => {
    if (!Array.isArray(input.recipes)) return bad("recipes");
    return listCookingRecipes(input.recipes);
  }),
  // Plan only: execution stays on the craft path (executeCraftPlan);
  // absent authored effects = null, no buff invented (module rule).
  plan: op((ctx, input) => {
    if (!isObj(input.recipe)) return bad("recipe");
    return planCook({ recipe: input.recipe,
      inventoryRows: Array.isArray(input.inventoryRows) ? input.inventoryRows : [] });
  }),
});

reg("equipment-slots", "SY-G03", "cf.gear.equipmentSlots", {
  // Validation only; persistence stays loadout.js equipItem. Row is the
  // owned inventory row the caller proves, as the legacy route does.
  validate: op((ctx, input) => {
    if (typeof input.slot !== "string") return bad("slot");
    if (input.row !== null && input.row !== undefined && !isObj(input.row))
      {return bad("row");}
    return validateEquip({ slot: input.slot, row: input.row ?? null,
      equipped: isObj(input.equipped) ? input.equipped : {} });
  }),
});

reg("gathering-nodes", "SY-G13", "cf.gear.gatheringNodes", {
  registry: op((ctx, input) => {
    if (!Array.isArray(input.rows)) return bad("rows");
    const r = createNodeRegistry(input.rows);
    return { ok: true, nodeCount: r.nodes.size, rejected: r.rejected,
      byLand: r.byLand, landsCovered: r.landsCovered,
      landsMissing: r.landsMissing };
  }),
  // Pure gather step over a caller-supplied real node row; amount is the
  // caller's estimateYield result — yield math is not invented here, and
  // no row is persisted by this op (world-gathering owns the write).
  gather: op((ctx, input) => {
    if (!isObj(input.node)) return bad("node");
    const nowSec = Number.isFinite(input.nowSec)
      ? input.nowSec : Math.floor(ctx.now / 1000);
    return gatherStep(input.node, {
      tool: typeof input.tool === "string" ? input.tool : "hands",
      amount: input.amount,
      playerPos: isObj(input.playerPos) ? input.playerPos : null, nowSec });
  }),
  state: op((ctx, input) => {
    if (!isObj(input.node)) return bad("node");
    const nowSec = Number.isFinite(input.nowSec)
      ? input.nowSec : Math.floor(ctx.now / 1000);
    return { ok: true, ...nodeState(input.node, nowSec) };
  }),
});

reg("inventory-sync", "SY-G06", "cf.gear.inventorySync", {
  diff: op((ctx, input) => {
    if (!Array.isArray(input.prevRows) || !Array.isArray(input.nextRows)
        || !input.deltaId) return bad("prevRows/nextRows/deltaId");
    return diffInventory(input.prevRows, input.nextRows, input.deltaId);
  }),
  apply: op((ctx, input) => {
    if (!isObj(input.delta)) return bad("delta");
    const state = stateful(ctx, "sync",
      () => createSyncState(Array.isArray(input.rows) ? input.rows : []));
    return applyDelta(state, input.delta);
  }),
  // Snapshot persistence: ctx.db + authenticated user only; a payload
  // userId is never read. Missing db refuses honestly.
  save: op((ctx, input) => needDb(ctx) || (Array.isArray(input.rows)
    ? saveSnapshot(ctx.db, ctx.userId, input.rows) : bad("rows"))),
  load: op((ctx) => needDb(ctx) || loadSnapshot(ctx.db, ctx.userId)),
});

reg("item-tooltip", "SY-G04", "cf.gear.tooltips", {
  build: op((ctx, input) => {
    if (!isObj(input.row)) return bad("row");
    return buildTooltip(input.row);
  }),
});

reg("loot-drops", "SY-C35", "cf.loot.drops", {
  // Server roll only: clientDrops/rolledBy from the payload are never
  // forwarded, and the seed is derived server-side from world+death so a
  // client cannot shop seeds for a better roll. Same death re-rolls
  // identically (auditable).
  roll: op((ctx, input) => {
    if (!input.speciesId || !input.deathId) return bad("speciesId/deathId");
    return rollServerLoot({ speciesId: input.speciesId,
      deathId: input.deathId,
      seed: `phase1:${ctx.worldId ?? "no-world"}:${input.deathId}`,
      rolledBy: "server" });
  }),
});

reg("loot-identity", "SY-09", "cf.loot.identity", {
  // Maps a creature kill to the onNpcDeath shape with the SY-C20 stable
  // id. Dispatch into npc-legacy stays caller-side (gateway death path);
  // this op records nothing and invents no identity. Killer = ctx.userId.
  map: op((ctx, input) => mapCreatureKill({
    worldId: ctx.worldId ?? input.worldId ?? null,
    spawnKey: input.spawnKey ?? null, archetype: input.archetype ?? null,
    hostileId: input.hostileId ?? null, killerId: ctx.userId,
    cause: typeof input.cause === "string" ? input.cause : "combat",
    npc: isObj(input.npc) ? input.npc : null })),
});

reg("loot-pickup", "SY-G07", "cf.loot.pickup", {
  register: op((ctx, input) => {
    if (!input.dropId || !input.item_id) return bad("dropId/item_id");
    return registerDrop(stateful(ctx, "drops", () => createDropRegistry()), {
      dropId: input.dropId, deathId: input.deathId ?? null,
      item_id: input.item_id, quantity: input.quantity,
      rarity: input.rarity ?? null, x: input.x, z: input.z,
      ownerId: input.ownerId ?? null, nowMs: nowOf(ctx, input) });
  }),
  // Claim validates ownership window + distance + inventory space in the
  // module before marking claimed; claimer is the authenticated user.
  claim: op((ctx, input) => {
    if (!input.dropId || !input.claimId) return bad("dropId/claimId");
    if (!isObj(input.inventory) || !Array.isArray(input.inventory.rows))
      {return bad("inventory.rows");}
    // Clone rows so the module's addItem cannot mutate caller objects
    // beyond the returned result.
    const inventory = { rows: input.inventory.rows.map((r) => ({ ...r })),
      maxSlots: input.inventory.maxSlots };
    const res = claimPickup(
      stateful(ctx, "drops", () => createDropRegistry()), {
        dropId: input.dropId, claimId: input.claimId, userId: ctx.userId,
        playerPos: isObj(input.playerPos) ? input.playerPos : null,
        inventory, nowMs: nowOf(ctx, input) });
    return res.ok ? { ...res, inventoryRows: inventory.rows } : res;
  }),
});

reg("rest-retry", "SY-G05", "cf.net.restRetry", {
  classify: op((ctx, input) => {
    if (!isObj(input.result)) return bad("result");
    return { ok: true, ...classifyRetry(input.result, {
      attempt: Number.isInteger(input.attempt) ? input.attempt : 1,
      method: typeof input.method === "string" ? input.method : "GET",
      idempotencyKey: input.idempotencyKey ?? null }) };
  }),
  admitOffline: op((ctx, input) => ({ ok: true, ...admitOffline({
    method: typeof input.method === "string" ? input.method : "GET",
    path: typeof input.path === "string" ? input.path : "",
    idempotencyKey: input.idempotencyKey ?? null }) })),
});

// ---- Quest (B6 + B7 objectives) -------------------------------------------

reg("quest-authority-unify", "AD-01", "cf.quest.authority", {
  // Dispatch already proved the flag on, so routing runs flagOn:true —
  // legacy actions answer an explicit redirect to the authority path.
  route: op((ctx, input) => {
    if (typeof input.action !== "string") return bad("action");
    return routeQuestAction(input.action, { flagOn: true });
  }),
  classify: op(() => {
    const c = classifyQuestPaths();
    return { ok: true, byClass: c.byClass, legacyCount: c.legacyCount,
      pathCount: c.paths.length };
  }),
});

reg("quest-givers", "AD-A04", "cf.quest.giverMarkers", {
  markers: op((ctx, input) => {
    if (!Array.isArray(input.quests)) return bad("quests");
    return deriveGiverMarkers({ quests: input.quests,
      playerStatus: isObj(input.playerStatus) ? input.playerStatus : {},
      npcPositions: isObj(input.npcPositions) ? input.npcPositions : {} });
  }),
});

reg("quest-journal", "AD-A02", "cf.quest.journal", {
  // Real server quest tables via ctx.db; journal is the authenticated
  // user's own. Missing db/world refuses — prose is never invented.
  journal: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    const worldId = ctx.worldId ?? input.worldId ?? null;
    if (!worldId) return { ok: false, reason: "world_required" };
    const journal = getJournal(ctx.db, ctx.userId, worldId);
    if (!journal.ok) return journal;
    return { ...journal,
      lines: journal.entries.map((e) => journalLines(e)) };
  }),
});

reg("quest-sync", "AD-A05", "cf.quest.sync", {
  // Idempotent quest:report over quest-report.reportObjective (server
  // validates accepted quest + real objective + world; kill/gather/talk
  // refused as server-recorded). Reporter is the authenticated user.
  report: op((ctx, input) => {
    const noDb = needDb(ctx); if (noDb) return noDb;
    if (!input.questId || !input.type || !input.target)
      {return bad("questId/type/target");}
    const worldId = ctx.worldId ?? input.worldId ?? null;
    if (!worldId) return { ok: false, reason: "world_required" };
    return stateful(ctx, "sync", () => createQuestSync()).report(ctx.db, {
      userId: ctx.userId, worldId, questId: input.questId,
      type: input.type, target: input.target,
      liveWorldId: input.liveWorldId ?? null,
      reportId: input.reportId ?? null,
      ...(Number.isFinite(input.now) ? { now: input.now } : {}) });
  }),
});

reg("quest-tracker", "AD-A03", "cf.quest.tracker", {
  track: op((ctx, input) => {
    if (!isObj(input.entry)) return bad("entry");
    const tracker = buildTracker(input.entry, {
      positions: isObj(input.positions) ? input.positions : {},
      playerPos: isObj(input.playerPos) ? input.playerPos : null });
    return tracker.ok ? { ...tracker, line: trackerLine(tracker) } : tracker;
  }),
});

reg("observe-objective", "AD-A06", "cf.quest.observeObjective", {
  // Validates against an authored observe objective; unknown positions
  // report position-unverified, never a claimed check. Progress itself
  // still goes through quest-sync/reportObjective authority.
  validate: op((ctx, input) => {
    if (!isObj(input.quest) || !input.target) return bad("quest/target");
    return validateObserveReport({ quest: input.quest,
      objectiveId: input.objectiveId ?? null, target: input.target,
      playerWorldId: ctx.worldId ?? input.playerWorldId ?? null,
      playerPos: isObj(input.playerPos) ? input.playerPos : null,
      targetPos: isObj(input.targetPos) ? input.targetPos : null,
      lastReportAtMs: Number.isFinite(input.lastReportAtMs)
        ? input.lastReportAtMs : null,
      nowMs: nowOf(ctx, input) });
  }),
});

reg("relic-anyof-travel", "AD-A07", "cf.quest.relicAnyOfTravel", {
  anyOf: op((ctx, input) => {
    if (!isObj(input.objective)) return bad("objective");
    if (input.report !== undefined) {
      if (!isObj(input.report)) return bad("report");
      return validateAnyOfReport(input.objective, input.report);
    }
    return { ok: true, ...evaluateAnyOf(input.objective,
      isObj(input.progress) ? input.progress : {}) };
  }),
  travel: op((ctx, input) => {
    if (!isObj(input.objective)) return bad("objective");
    // Arrival is judged on the server-known live world (ctx.worldId),
    // never a client-claimed one.
    return { ok: true, ...evaluateTravel(input.objective, {
      liveWorldId: ctx.worldId ?? null,
      positionSamples: Array.isArray(input.positionSamples)
        ? input.positionSamples : [] }) };
  }),
  relic: op((ctx, input) => {
    if (!isObj(input.quest)) return bad("quest");
    return { ok: true, ...evaluateRelic(input.quest,
      Array.isArray(input.inventoryRows) ? input.inventoryRows : []) };
  }),
});

// ---- Creative + mature + death (B7) ---------------------------------------
// Creative designs keep the module's non-physics label + licence gate;
// firearms/spells are Creative-mode items, never engineering verdicts.

reg("content-packs", "SY-01", "cf.core.contentPacks", {
  validate: op((ctx, input) => {
    if (!isObj(input.manifest)) return bad("manifest");
    const existing = new Set(Array.isArray(input.existingFiles)
      ? input.existingFiles : []);
    return validatePackManifest(input.manifest,
      { exists: (f) => existing.has(f) });
  }),
  register: op((ctx, input) => {
    if (!isObj(input.manifest)) return bad("manifest");
    // Registry's exists() reads the caller-declared file listing held in
    // state; a manifest declaring absent files is refused, never loaded.
    const listing = stateful(ctx, "listing", () => new Set());
    listing.clear();
    for (const f of Array.isArray(input.existingFiles) ? input.existingFiles : [])
      {listing.add(f);}
    const registry = stateful(ctx, "registry",
      () => createPackRegistry({ exists: (f) => listing.has(f) }));
    const res = registry.register(input.manifest);
    return res.ok ? { ...res, registered: registry.size() } : res;
  }),
  modules: op((ctx, input) => {
    if (!Array.isArray(input.dirNames)) return bad("dirNames");
    const packs = modulePacksFromListing(input.dirNames);
    return { ok: true, packs,
      present: packs.filter((p) => p.present).length,
      missing: packs.filter((p) => !p.present).map((p) => p.module) };
  }),
});

reg("death-respawn", "SY-C17", "cf.mature.deathRespawn", {
  // Mature-gated on top of the system flag. Death state is never
  // invented: claim alone does not kill, confirm requires the caller's
  // own player row (id must equal the authenticated user) + serverHp,
  // respawn refuses until penalty was actually applied by confirmation.
  // Sparks/CC charged stay 0 (module penalty shape; money off).
  claim: op((ctx, input) => matureGate(ctx) || claimDeath(
    stateful(ctx, "flow", () => createDeathFlow()),
    { cause: input.cause ?? null, nowMs: nowOf(ctx, input) })),
  confirm: op((ctx, input) => {
    const gate = matureGate(ctx); if (gate) return gate;
    if (!isObj(input.player) || !input.player.id) return bad("player");
    if (String(input.player.id) !== String(ctx.userId))
      {return { ok: false, reason: "player_mismatch",
        note: "death confirmation only for the authenticated player's own row" };}
    return confirmDeath(stateful(ctx, "flow", () => createDeathFlow()), {
      player: input.player,
      cause: typeof input.cause === "string" ? input.cause : "combat",
      killer: isObj(input.killer) ? input.killer : null,
      serverHp: Number.isFinite(input.serverHp) ? input.serverHp : null,
      nowMs: nowOf(ctx, input) });
  }),
  respawn: op((ctx, input) => matureGate(ctx) || respawnPlayer(
    stateful(ctx, "flow", () => createDeathFlow()),
    { anchor: isObj(input.anchor) ? input.anchor : null })),
  presentation: op((ctx, input) => {
    const gate = matureGate(ctx); if (gate) return gate;
    const viewer = isObj(input.viewer) ? input.viewer : {};
    return { ok: true, ...deathPresentation(
      stateful(ctx, "flow", () => createDeathFlow()), viewer) };
  }),
});

reg("firearms", "SY-C36", "cf.combat.firearms", {
  // Creative-mode item: design must pass CI-08 label+licence validation
  // inside createFirearm; state held per designId in ctx.state. Output
  // carries the Creative label; damage/stats only from the design.
  create: op((ctx, input) => {
    if (!isObj(input.design)) return bad("design");
    const res = createFirearm(input.design);
    if (!res.ok) return res;
    stateful(ctx, "guns", () => new Map())
      .set(res.firearm.designId, res.firearm);
    return { ok: true, firearm: { ...res.firearm },
      label: res.firearm.label, creative: true };
  }),
  loadReload: op((ctx, input) => {
    const gun = stateful(ctx, "guns", () => new Map()).get(input.designId);
    if (!gun) {return { ok: false, reason: "unknown_firearm",
      note: "create the Creative design first; no weapon state invented" };}
    if (Number.isInteger(input.rounds)) {
      const loaded = loadReserve(gun, input.rounds);
      if (!loaded.ok) return loaded;
    }
    const started = startReload(gun, nowOf(ctx, input));
    if (!started.ok) return started;
    const finished = Number.isFinite(input.finishAtMs)
      ? finishReloadIfReady(gun, input.finishAtMs) : null;
    return { ok: true, readyAtMs: started.readyAtMs, finished,
      inMagazine: gun.inMagazine, reserve: gun.reserve,
      label: gun.label, creative: true };
  }),
  fire: op((ctx, input) => {
    const gun = stateful(ctx, "guns", () => new Map()).get(input.designId);
    if (!gun) {return { ok: false, reason: "unknown_firearm",
      note: "create the Creative design first; no weapon state invented" };}
    const res = fire(gun, {
      mode: input.mode === "projectile" ? "projectile" : "hitscan",
      origin: input.origin, direction: input.direction,
      muzzleVelocity: Number.isFinite(input.muzzleVelocity)
        ? input.muzzleVelocity : null,
      targets: Array.isArray(input.targets) ? input.targets : [],
      nowMs: nowOf(ctx, input) });
    // step() closure (projectile mode) is not wire data; drop it.
    const { step, ...wire } = res;
    return { ...wire, label: gun.label, creative: true,
      inMagazine: gun.inMagazine, shotsFired: gun.shotsFired };
  }),
});

reg("gunsmithing-bench", "SY-G11", "cf.creative.gunsmithingBench", {
  panel: op((ctx, input) => ({ ok: true, creative: true,
    ...buildBenchPanel({ parts: Array.isArray(input.parts) ? input.parts : [] }) })),
  validate: op((ctx, input) => {
    if (!isObj(input.selection)) return bad("selection");
    return { ...validateRecipe(input.selection), creative: true };
  }),
  assemble: op((ctx, input) => {
    if (!isObj(input.selection)) return bad("selection");
    const res = assembleDesign(input.selection,
      { designId: input.designId, licence: input.licence });
    return res.ok ? { ...res, label: res.design.label, creative: true } : res;
  }),
});

reg("ragdoll", "MA-05", "cf.mature.ragdolls", {
  // Full mature stack: system flag (consumer) + cf.mature (here) +
  // account eligibility + explicit gore setting (module gate). Any gate
  // closed = death-anim fallback, gore default off.
  gate: op((ctx, input) => {
    const gate = matureGate(ctx); if (gate) return gate;
    const res = ragdollGate({
      account: isObj(input.account) ? input.account : null,
      stored: isObj(input.stored) ? input.stored : null,
      matureFlagOn: true, ragdollFlagOn: true });
    const state = input.entityId
      ? createRagdollState(input.entityId, res) : null;
    return { ok: true, ...res, state: state?.state ?? null };
  }),
  impulse: op((ctx, input) => {
    const gate = matureGate(ctx); if (gate) return gate;
    return deriveImpulse({ impulse: input.impulse,
      direction: input.direction,
      massKg: Number.isFinite(input.massKg) ? input.massKg : null });
  }),
});

reg("retire-defense-evaluator", "SY-10", "cf.combat.unifiedDefense", {
  // Behaviour = mapping a legacy outcome onto the unified HitResolver
  // grammar + naming the live route. There is no second evaluator.
  map: op((ctx, input) => {
    if (typeof input.outcome !== "string") return bad("outcome");
    const unified = mapLegacyOutcome(input.outcome);
    if (unified === null)
      {return { ok: false, reason: "unknown_legacy_outcome",
        outcome: input.outcome, ...defenseRoute({ flagOn: true }) };}
    return { ok: true, legacyOutcome: input.outcome,
      unifiedOutcome: unified, ...defenseRoute({ flagOn: true }) };
  }),
});

reg("spellcrafting-desk", "SY-G12", "cf.creative.spellcraftingDesk", {
  panel: op((ctx, input) => ({ ok: true, creative: true,
    ...buildDeskPanel({
      components: Array.isArray(input.components) ? input.components : [] }) })),
  validate: op((ctx, input) => {
    if (!isObj(input.selection)) return bad("selection");
    return { ...validateSpellRecipe(input.selection), creative: true };
  }),
  // Cast cost only from a caller-supplied cost row; absent = castRow
  // null + costTuningPending (module rule — no free casts minted).
  assemble: op((ctx, input) => {
    if (!isObj(input.selection)) return bad("selection");
    const res = assembleSpell(input.selection, {
      designId: input.designId, licence: input.licence,
      costRow: isObj(input.costRow) ? input.costRow : null });
    return res.ok ? { ...res, label: res.design.label, creative: true } : res;
  }),
});

reg("weapon-trails", "AR-P02", "cf.combat.weaponTrails", {
  derive: op((ctx, input) => {
    if (!Array.isArray(input.samples)) return bad("samples");
    return deriveTrail(input.samples, { nowMs: nowOf(ctx, input),
      reducedMotion: input.reducedMotion === true });
  }),
});
