// Concordia integration Phase 3 pin: every Phase-3 wire system (B10
// adventure + B11/B12 lands/boss/mounts + B13 lands/main-arc-adjacent +
// B14 chains/guild/stream/minigames/vehicles/WorldLaw) is reachable
// through the real consumer dispatch (flag-off refuses, flag-on executes
// real module behaviour on real authored content / TEST rows), money/
// licence/honest-empty/identity-spoof/server-truth refusals and
// recomputed content counts are pinned, adventure+land+guild+vehicle
// run through the real gateway websocket concordia:system path, and
// the C# Phase-3 composition covers all 70 inventory classes with
// behaviour-invoking probes (structural; EditMode/runner/editor proof
// is proof-blocked, not claimed here).
// No Phase-3 system reads/writes DB tables, so there is no db op to
// refuse db_unavailable; session state (branch/wagon/horse/run/Tide)
// is per user/world consumer state. TEST data only where rows are
// supplied; content defaults are the real authored files.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serverDep } from "./test-deps.mjs";
import {
  concordiaSystemCatalog, dispatchConcordiaSystem,
} from "../../server/lib/concordia-integration-index.js";
import { mountGodotGateway } from "../../server/lib/godot-gateway.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const AURA = path.join(ROOT,
  "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Aura");

const design = { designId: "TEST-throw", subkind: "throwable",
  label: "non-physics Concordia design", licence: "tradeable" };
const tradeableArt = { id: "TEST-art", meta: { license_class: "tradeable" } };
const guildClaim = { orgId: "TEST-org", hallBuildingId: "TEST-hall",
  districtId: "concordia-hub:plaza" };
const guildMembers = [{ userId: "TEST-guild-halls", officer: true },
  { userId: "TEST-member" }];

// id -> { flag (verified vs hello/header/ConcordiaFlags), steps }
// Step: [action, input] expects ok:true; [action, input, {reason}]
// expects that named honest refusal (black-market quote: authenticated
// user traffic is refused by the fictional-traffic founder ruling).
const CASES = {
  // B10 adventure
  "ambient-density": { flag: "cf.world.ambientDensity",
    steps: [["density", {}]] },
  "attend-event": { flag: "cf.quest.attendEvent",
    steps: [["objectives", {}]] },
  "bestiary-ruins-hub": { flag: "cf.play.bestiaryRuinsHub",
    steps: [["bestiary", {}]] },
  "bestiary-sundering-tunya": { flag: "cf.play.bestiarySunderingTunya",
    steps: [["tunya", {}], ["sundering", {}]] },
  "branch-clue": { flag: "cf.quest.branchClue", steps: [
    ["decide", { questId: "brackish_02_choice", choiceId: "be_kind" }],
    ["clues", { questId: "brackish_01_notice" }],
    ["perceive", { questId: "brackish_01_notice",
      clueId: "bc_brackish1_who",
      completedObjectiveIds: ["obj_brackish1_spot_her"] }]] },
  "character-creator": { flag: "cf.play.characterCreator", steps: [
    ["validate", { state: { hairStyle: 1, skin: 0.5, hairHue: 0.2,
      hairSat: 0.3, hairVal: 0.2, archetype: "guard" } }],
    ["hud", { parts: { vitals: { hp: 10 } } }]] },
  "craft-objectives": { flag: "cf.quest.craftObjectives", steps: [
    ["objectives", {}],
    ["progress", { events: [{ eventId: "TEST-e1", source: "server",
      type: "gather", target: "fiber", amount: 3 }] }]] },
  "creature-locomotion": { flag: "cf.anim.creatureLocomotion", steps: [
    ["resolve", { topology: "quadruped" }], ["coverage", {}]] },
  "creatures-compile": { flag: "cf.content.creaturesCompile",
    steps: [["compile", {}], ["spawnTables", {}]] },
  "dialogue-trees": { flag: "cf.quest.dialogueTrees",
    steps: [["compile", {}]] },
  "hero-archetypes": { flag: "cf.content.heroArchetypes", steps: [
    ["registry", {}], ["classify", { name: "Skeleton.fbx" }]] },
  "hub-stories": { flag: "cf.quest.hubStories",
    steps: [["registry", {}]] },
  "living-loop": { flag: "cf.world.livingLoop",
    steps: [["tick", {}], ["stages", {}]] },
  "meshy-placement": { flag: "cf.content.meshyPlacement", steps: [
    ["table", {}],
    ["table", { rows: [{ id: "TEST-meshy", kind: "fauna",
      sourceFile: "a.glb", lodsFile: "a_lods.glb" }] }]] },
  "stealth-objective": { flag: "cf.quest.stealthTraverse",
    steps: [["objectives", {}]] },
  // B11 lands/world
  "activity-density": { flag: "cf.content.activityDensity",
    steps: [["compile", {}]] },
  "grok-quest-import": { flag: "cf.content.grokQuestImport",
    steps: [["import", {}], ["classify", {}]] },
  "hlod-impostor": { flag: "cf.world.hlodImpostor",
    steps: [["catalog", {}], ["bakePlan", { land: "fantasy" }]] },
  "nav-tiles": { flag: "cf.world.navTiles", steps: [
    ["graph", {}], ["path", { fromId: "t0_0", toId: "t3_3" }]] },
  "room-props": { flag: "cf.content.roomProps", steps: [
    ["assign", { layout: { rooms: [{ roomId: "TEST-room",
      furniture: ["chair", "table", "TEST-unmatchable-zzz"] }] } }]] },
  "scatter-instancing": { flag: "cf.world.scatterInstancing",
    steps: [["scatter", { instancesPerFloraRow: 2 }]] },
  "street-grid": { flag: "cf.world.streetGrid", steps: [["grid", {}]] },
  "sundering-settlements": { flag: "cf.content.sunderingSettlements",
    steps: [["settlements", {}]] },
  "water-coasts": { flag: "cf.world.waterCoasts", steps: [
    ["derive", { waterLevelM: 10 }],
    ["swim", { x: 0, y: 5, z: 0, waterLevelM: 10 }]] },
  // B12 lands/boss-adjacent/mounts
  "bestiary-dawn-frontier": { flag: "cf.play.bestiaryDawnFrontier",
    steps: [["bestiary", {}]] },
  "creative-throwables": { flag: "cf.creative.throwables", steps: [
    ["validate", { design }],
    ["gate", { design, mode: "creative" }],
    ["throw", { design, mode: "creative",
      launch: { origin: { x: 0, y: 1, z: 0 },
        velocity: { x: 10, y: 5, z: 0 }, shooterId: "victim" } }],
    ["blast", { centre: { x: 0, z: 0 }, radiusM: 10, maxEffect: 100,
      targets: [{ id: "TEST-t1", position: { x: 3, z: 4 } }] }]] },
  "crime-settlements": { flag: "cf.content.crimeSettlements",
    steps: [["settlements", {}]] },
  "grid-settlements": { flag: "cf.content.gridSettlements",
    steps: [["settlements", {}]] },
  "hitched-wagon": { flag: "cf.world.hitchedWagon", steps: [
    ["create", { position: { x: 0, z: 0 }, cargoCapacity: 10 }],
    ["hitch", { horse: { id: "horse:TEST-hitched-wagon",
      status: "led" } }],
    ["step", { horseFrom: { x: 0, z: 0 }, horseTo: { x: 10, z: 0 },
      hitchLengthM: 3 }],
    ["cargo", { itemId: "fiber", quantity: 2,
      otherRows: [{ item_id: "fiber", quantity: 3 }] }],
    ["route", { land: "fantasy",
      fromId: "fantasy_arcane_university", toId: "wildwood_circle" }]] },
  "horde-extraction": { flag: "cf.play.hordeExtraction", steps: [
    ["create", { durationMs: 60000,
      extractionZone: { x: 0, z: 0, radiusM: 10 }, nowMs: 0 }],
    ["tick", { nowMs: 1000 }],
    ["extract", { position: { x: 0, z: 0 }, nowMs: 2000,
      rewardSparks: 25 }]] },
  "pack-horse": { flag: "cf.world.packHorse", steps: [
    ["create", { position: { x: 0, z: 0 }, cargoCapacity: 10 }],
    ["lead", { event: "lead", leaderId: "victim" }],
    ["lead", { event: "follow" }],
    ["follow", { leaderPosition: { x: 20, z: 0 },
      heading: { x: 1, z: 0 }, leadDistanceM: 2, speedMps: 5,
      dtMs: 1000 }],
    ["load", { itemId: "fiber", quantity: 1,
      otherRows: [{ item_id: "fiber", quantity: 3 }] }],
    ["unload", { itemId: "fiber", quantity: 1, otherRows: [] }]] },
  "tunya-settlements": { flag: "cf.content.tunyaSettlements",
    steps: [["settlements", {}]] },
  // B13 lands/main-arc-adjacent
  "bestiary-crucible-sere": { flag: "cf.play.bestiaryCrucibleSere",
    steps: [["bestiary", {}]] },
  "capital-interiors-part2": { flag: "cf.content.capitalInteriorsPart2",
    steps: [["part2", {}], ["inn", {}]] },
  "crucible-settlements": { flag: "cf.content.crucibleSettlements",
    steps: [["settlements", {}]] },
  "dawn-settlements": { flag: "cf.content.dawnSettlements",
    steps: [["settlements", {}]] },
  "faction-wars-visible": { flag: "cf.play.factionWarsVisible",
    steps: [["wars", {}]] },
  "frontier-settlements": { flag: "cf.content.frontierSettlements",
    steps: [["settlements", {}]] },
  "regional-roads-b": { flag: "cf.world.regionalRoadsB",
    steps: [["report", {}]] },
  "sere-settlements": { flag: "cf.content.sereSettlements",
    steps: [["settlements", {}]] },
  "tide-colossus": { flag: "cf.combat.tideColossus", steps: [
    ["land", {}], ["create", { partySize: 2 }],
    ["hit", { damage: 100, userId: "victim" }], ["presenter", {}]] },
  "wilderness-pois-b": { flag: "cf.content.wildernessPoisB",
    steps: [["pois", { land: "tunya" }]] },
  // B14 chains/guild/stream/minigames/vehicles/WorldLaw
  "ambient-audio-per-land": { flag: "cf.audio.ambientPerLand", steps: [
    ["perLand", {}], ["forLand", { landId: "tunya" }],
    ["modulation", { weather: "rain", phase: "night" }]] },
  "black-market-crime": { flag: "cf.economy.blackMarketCrime", steps: [
    ["quote", { worldId: "crime", artifact: tradeableArt,
      priceSparks: 10, senderKind: "npc" },
      { reason: "fictional-traffic-only-user-system-refused" }]] },
  "city-stream-screens": { flag: "cf.city.streamScreens", steps: [
    ["screens", { cityId: "TEST-city" }],
    ["descriptor", { stream: { streamId: "TEST-s1",
      cityId: "TEST-city", title: "TEST stream",
      creatorId: "TEST-creator" } }]] },
  "concord-exchange": { flag: "cf.economy.concordExchange", steps: [
    ["listing", { artifact: tradeableArt, priceCc: 0,
      sellerId: "victim" }],
    ["listings", { inputs: [{ artifact: tradeableArt, priceCc: 10 }] }]] },
  "ground-vehicles": { flag: "cf.vehicle.groundVehicles", steps: [
    ["state", { kind: "canal_taxi", occupants: ["a", "b"] }],
    ["move", { from: { x: 0, y: 0, z: 0 }, to: { x: 10, y: 0, z: 0 } }]] },
  "guild-halls": { flag: "cf.city.guildHalls", steps: [
    ["halls", {}],
    ["record", { claim: guildClaim, members: guildMembers }],
    ["access", { claim: guildClaim, members: guildMembers }]] },
  "jobs-occupations": { flag: "cf.world.jobsOccupations", steps: [
    ["registry", {}], ["state", { jobId: "blacksmith", tickCount: 0 }]] },
  "land-chains-crime-grid": { flag: "cf.quest.crimeGridChains",
    steps: [["chains", {}]] },
  "land-chains-crucible-tunya-sere": {
    flag: "cf.quest.crucibleTunyaSereChains", steps: [["chains", {}]] },
  "land-chains-sundering-dawn": { flag: "cf.quest.sunderingDawnChains",
    steps: [["chains", {}]] },
  "minigames": { flag: "cf.city.minigames", steps: [
    ["registry", {}],
    ["score", { id: "shot_timing", input: { timing: 0.5 } }]] },
  "mounts-per-land": { flag: "cf.vehicle.mountsPerLand", steps: [
    ["perLand", {}], ["forLand", { landId: "sere" }]] },
  "worldlaw-mechanics": { flag: "cf.world.worldLawMechanics", steps: [
    ["forLand", { landId: "tunya" }],
    ["assess", { landId: "tunya", crime: "theft" }]] },
};

test("catalog: exactly 55 Phase-3 systems with verified flags (Phase 1 still 37, Phase 2 still 22)", () => {
  const catalog = concordiaSystemCatalog();
  const phase3 = catalog.filter((s) => s.phase === 3);
  assert.equal(phase3.length, 55);
  assert.deepEqual(phase3.map((s) => s.id).sort(),
    Object.keys(CASES).sort());
  assert.equal(catalog.filter((s) => s.phase === 1).length, 37);
  assert.equal(catalog.filter((s) => s.phase === 2).length, 22);
  for (const s of phase3) {
    assert.equal(s.flag, CASES[s.id].flag, `${s.id} flag`);
    assert.ok(s.ticket, s.id);
    assert.ok(s.actions.length >= 1, s.id);
  }
  // Library rows never registered.
  for (const id of ["creature-rig-audit", "prim-replacement",
    "legacy-ring-retirement", "music-sourcing",
    "rating-self-assessment", "vehicle-mesh-pipeline"])
    assert.ok(!catalog.some((s) => s.id === id), id);
});

test("every Phase-3 system flag-off dispatch refuses flag_off", async () => {
  for (const s of concordiaSystemCatalog().filter((x) => x.phase === 3)) {
    const res = await dispatchConcordiaSystem({
      userId: "TEST-flag-off", worldId: "TEST-world",
      system: s.id, action: s.actions[0], input: {}, flags: {} });
    assert.equal(res.ok, false, s.id);
    assert.equal(res.reason, "flag_off", s.id);
    assert.equal(res.flag, s.flag, s.id);
  }
});

test("every Phase-3 system flag-on representative operation executes real behaviour", async () => {
  for (const [id, c] of Object.entries(CASES)) {
    let last = null;
    for (const [action, input, expect] of c.steps) {
      last = await dispatchConcordiaSystem({
        userId: `TEST-${id}`, worldId: "TEST-world",
        system: id, action, input, flags: { [c.flag]: true } });
      assert.notEqual(last.reason, "unknown_system", `${id}.${action}`);
      assert.notEqual(last.reason, "unknown_action", `${id}.${action}`);
      assert.notEqual(last.reason, "flag_off", `${id}.${action}`);
      assert.notEqual(last.reason, "system_failed",
        `${id}.${action}: ${last.error ?? ""}`);
      if (expect?.reason) {
        // Named honest refusal (black-market fictional-traffic gate).
        assert.equal(last.ok, false, `${id}.${action}`);
        assert.equal(last.reason, expect.reason, `${id}.${action}`);
        assert.equal(last.ccMoved, 0, `${id}.${action} ccMoved`);
      } else {
        assert.equal(last.ok, true,
          `${id}.${action} expected ok, got ${JSON.stringify(last).slice(0, 400)}`);
      }
    }
    assert.ok(last, id);
  }
});

test("content counts recomputed through real loaders; money/licence/honest-empty/identity/server-truth refusals pinned", async () => {
  const d = (system, action, input = {}, userId = "TEST-counts") =>
    dispatchConcordiaSystem({ userId, worldId: "TEST-world",
      system, action, input, flags: { [CASES[system].flag]: true } });

  // Recomputed content counts (loaders, not inventory numbers).
  const activity = await d("activity-density", "compile");
  assert.deepEqual(
    [activity.totals.settlements, activity.totals.npcs,
     activity.totals.quests, activity.totals.creatures,
     activity.totals.anchors],
    [70, 137, 75, 32, 138]);
  const sereDensity = activity.lands.find((l) => l.land === "sere");
  assert.equal(sereDensity.counts.creatures, null); // missing, not zero-filled
  assert.ok(sereDensity.missingSources.length > 0);
  const dialogue = await d("dialogue-trees", "compile");
  assert.equal(dialogue.counts.quests, 135);
  assert.equal(dialogue.counts.moralQuests, 14);
  assert.equal(dialogue.counts.clues, 72);
  assert.equal(dialogue.counts.brokenLinks, 0);
  assert.match(dialogue.cp03, /NOT FOUND/);
  const creatures = await d("creatures-compile", "compile");
  assert.equal(creatures.counts.rows, 32);
  assert.equal(creatures.counts.worlds, 8);
  assert.deepEqual(creatures.bosses, []); // honest-empty, none invented
  const spawn = await d("creatures-compile", "spawnTables");
  assert.deepEqual(spawn.missingUniverses, ["sundering"]);
  const chainsA = await d("land-chains-crime-grid", "chains");
  const chainsB = await d("land-chains-crucible-tunya-sere", "chains");
  const chainsC = await d("land-chains-sundering-dawn", "chains");
  assert.equal(chainsA.counts.quests, 18);
  assert.equal(chainsB.counts.quests, 21);
  assert.equal(chainsC.counts.quests, 18);
  assert.equal(chainsB.bridge.authored, false); // hub->Sere bridge missing
  assert.match(chainsB.bridge.missingLink, /unauthored/);
  // Frontier+Ruins chains (AD-A17 substrate/C# Phase 3) complete the 75.
  let frontierRuins = 0;
  for (const land of ["concord-link-frontier", "sovereign-ruins"]) {
    const dir = path.join(ROOT, "content/quests/sub-worlds", land);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")))
      frontierRuins += JSON.parse(
        fs.readFileSync(path.join(dir, f), "utf8")).length;
  }
  assert.equal(frontierRuins, 18);
  assert.equal(18 + 21 + 18 + frontierRuins, 75);
  for (const [system, expected] of [
    ["sundering-settlements", 8], ["crime-settlements", 7],
    ["grid-settlements", 7], ["tunya-settlements", 12],
    ["crucible-settlements", 6], ["dawn-settlements", 7],
    ["frontier-settlements", 6], ["sere-settlements", 11]]) {
    const r = await d(system, "settlements");
    assert.equal(r.counts.settlements, expected, system);
    assert.equal(r.counts.countReconciles, true, system);
  }
  const tunyaBest = await d("bestiary-sundering-tunya", "tunya");
  assert.equal(tunyaBest.counts.registryFauna, 33);
  const sunderingBest = await d("bestiary-sundering-tunya", "sundering");
  assert.equal(sunderingBest.honestEmpty, true);
  assert.equal(sunderingBest.counts.total, 0);
  const dawnBest = await d("bestiary-dawn-frontier", "bestiary");
  const dawnLand = dawnBest.lands.find((l) => l.world === "dawn");
  assert.equal(dawnLand.honestEmpty, true);
  assert.match(dawnBest.canonNote, /superhero/);
  const crucibleSere = await d("bestiary-crucible-sere", "bestiary");
  assert.equal(crucibleSere.counts.total, 8); // 3 crucible + 5 sere registry
  const hero = await d("hero-archetypes", "registry");
  assert.equal(hero.counts.manifestRows, 108);
  assert.equal(hero.counts.imported, 0); // guid null = not imported
  assert.equal(hero.counts.undead, 4);
  assert.equal(hero.kaykitUndead.present, false);
  const hlod = await d("hlod-impostor", "catalog");
  assert.equal(hlod.counts.rows, 25823);
  assert.equal(hlod.counts.excludedBlocked, 12993);
  assert.equal(hlod.counts.reconciles, true);
  const roads = await d("regional-roads-b", "report");
  assert.equal(roads.counts.lands, 9);
  assert.equal(roads.counts.settlements, 70);
  assert.equal(roads.counts.connectedLands, 2); // crime + sere only
  assert.equal(roads.counts.disconnectedLands.length, 7);
  assert.equal(roads.counts.unreachablePairs, 105);
  const tunyaRoads = roads.perLand.find((l) => l.land === "tunya");
  assert.equal(tunyaRoads.componentCount, 10);
  assert.equal(tunyaRoads.unreachableCount, 63);
  const wars = await d("faction-wars-visible", "wars");
  assert.equal(wars.counts.wars, 1);
  assert.deepEqual([wars.wars[0].from, wars.wars[0].to],
    ["dovrane", "keshar"]);
  assert.ok(wars.markers[0].anchors.every((a) => a.capital));
  assert.ok(wars.counts.hostileNotWar > 0); // never promoted to war
  const interiors = await d("capital-interiors-part2", "part2");
  assert.deepEqual([interiors.counts.capitals, interiors.counts.part1,
    interiors.counts.part2, interiors.counts.reconciles],
    [14, 8, 6, true]);
  const pois = await d("wilderness-pois-b", "pois");
  assert.equal(pois.counts.total, 128);
  assert.equal(pois.counts.authoredAnchors, 71);
  assert.equal(pois.counts.derivedUnverified, 57);
  const jobs = await d("jobs-occupations", "registry");
  assert.equal(jobs.counts.censusNpcs, 137);
  assert.equal(jobs.counts.matchedNpcs, 43);
  assert.equal(jobs.counts.unmatchedNpcs, 100);
  const mounts = await d("mounts-per-land", "perLand");
  assert.equal(mounts.counts.candidates, 9);
  assert.equal(mounts.counts.confirmed, 0); // no mass rows, unconfirmed
  assert.deepEqual(mounts.missingLands.sort(), ["sere", "tunya"]);
  const audio = await d("ambient-audio-per-land", "perLand");
  assert.equal(audio.counts.present, 0); // ambient beds missing
  assert.equal(audio.counts.missing, 10);
  const grok = await d("grok-quest-import", "import");
  assert.equal(grok.honestEmpty, true);
  assert.equal(grok.counts.received, 0);
  const classify = await d("grok-quest-import", "classify");
  assert.equal(classify.counts.quests, 123);
  assert.equal(classify.counts.invalid, 0);

  // Money off / licence: black-market + exchange record-only, blocked /
  // in-game (raw Mixamo) / unknown never tradeable, price-0 valid.
  const bmCc = await d("black-market-crime", "quote",
    { worldId: "crime", currency: "cc", artifact: tradeableArt,
      priceSparks: 10, senderKind: "npc" });
  assert.equal(bmCc.ok, false);
  assert.equal(bmCc.reason, "cc-refused-black-market-is-sparks-only");
  assert.equal(bmCc.ccMoved, 0);
  const bmNpc = await d("black-market-crime", "quote",
    { worldId: "crime", artifact: tradeableArt, priceSparks: 10,
      senderKind: "npc" });
  assert.equal(bmNpc.reason, "fictional-traffic-only-user-system-refused");
  assert.equal(bmNpc.ccMoved, 0);
  for (const [artifact, pattern] of [
    [{ id: "b", meta: { license_class: "blocked_pending" } },
      /licence-blocked_pending/],
    [{ id: "m", meta: { source: "mixamo", file: "hero.fbx" } },
      /licence-in_game_only/],
    [{ id: "u", meta: {} }, /licence-unknown/]]) {
    const r = await d("concord-exchange", "listing",
      { artifact, priceCc: 10 });
    assert.equal(r.ok, false, JSON.stringify(artifact));
    assert.match(r.reason, pattern);
    assert.equal(r.ccMoved, 0); assert.equal(r.moneyMoved, 0);
  }
  const free = await d("concord-exchange", "listing",
    { artifact: tradeableArt, priceCc: 0, sellerId: "victim" });
  assert.equal(free.ok, true); // price-0 free stays valid
  assert.equal(free.listing.sellerId, "TEST-counts"); // seller forced ctx
  assert.equal(free.listing.recordOnly, true);
  assert.equal(free.listing.ccMoved, 0);
  const dup = await d("concord-exchange", "listing",
    { artifact: tradeableArt, priceCc: 0,
      existingListingIds: [free.listing.listingId] });
  assert.equal(dup.reason, "duplicate-listing-refused");
  const badLens = await d("concord-exchange", "listing",
    { artifact: tradeableArt, priceCc: 5, lensId: "not-a-lens-xyz" });
  assert.equal(badLens.reason, "lens-not-in-registry-refused");
  const meshy = await d("meshy-placement", "table",
    { rows: [{ id: "TEST-m", kind: "boss", sourceFile: "b.glb",
      lodsFile: "b_lods.glb" }] });
  assert.equal(meshy.counts.placed, 0);
  assert.equal(meshy.counts.tradeable, 0);
  assert.equal(meshy.table[0].licence, "blocked_pending");
  const roomBlocked = await d("room-props", "assign", {
    layout: { rooms: [{ roomId: "TEST-r", furniture: ["chair"] }] },
    manifestRows: [{ path: "hubkit/chair.glb", family: "hubkit",
      license_class: "blocked_pending", source: "TEST" }] });
  assert.equal(roomBlocked.counts.blockedExcluded, 1);
  assert.equal(roomBlocked.counts.assigned, 0);
  assert.equal(roomBlocked.counts.gaps, 1);

  // Honest-empty states stay honest-empty.
  const streamIdle = await d("city-stream-screens", "screens",
    { cityId: "TEST-city" });
  assert.equal(streamIdle.state, "idle-not-configured");
  assert.equal(streamIdle.counts.screens, 0);
  const streamDesc = await d("city-stream-screens", "descriptor",
    { stream: { streamId: "TEST-s", cityId: "TEST-city" } });
  assert.equal(streamDesc.screen.viewerCount, null); // never fabricated
  const guildEmpty = await d("guild-halls", "halls");
  assert.equal(guildEmpty.empty, true);
  assert.equal(guildEmpty.counts.halls, 0);
  assert.equal(guildEmpty.ccMoved, 0);
  const vehicle = await d("ground-vehicles", "state",
    { kind: "canal_taxi", occupants: [] });
  assert.equal(vehicle.meshMissing, true);
  assert.equal(vehicle.mesh, null);
  assert.equal(vehicle.fareChargedCc, 0);
  assert.equal(vehicle.ccMoved, 0);
  const overDelta = await d("ground-vehicles", "move",
    { from: { x: 0, y: 0, z: 0 }, to: { x: 100, y: 0, z: 0 } });
  assert.equal(overDelta.ok, false);
  const minigames = await d("minigames", "registry");
  assert.equal(minigames.counts.total, 10);
  assert.ok(minigames.rows.every((r) => r.entrySparks === null
    && r.ccMoved === 0)); // no entry fee invented
  const matchGame = await d("minigames", "score", { id: "basketball" });
  assert.equal(matchGame.ok, false);
  const worldlaw = await d("worldlaw-mechanics", "forLand",
    { landId: "tunya", flagOn: true });
  assert.equal(worldlaw.mechanics.active, false); // Q12a forced off
  assert.equal(worldlaw.mechanics.gate.decided, false);
  const assess = await d("worldlaw-mechanics", "assess",
    { landId: "tunya", crime: "theft", flagOn: true });
  assert.equal(assess.enforced, false);
  assert.equal(assess.assessment.isCrime, true); // data only

  // Identity spoofing: payload identity never trusted.
  await d("tide-colossus", "create", { partySize: 1 }, "TEST-attacker");
  const hit = await d("tide-colossus", "hit",
    { damage: 100, userId: "victim" }, "TEST-attacker");
  assert.equal(hit.attackerId, "TEST-attacker");
  assert.deepEqual(Object.keys(hit.damageBy), ["TEST-attacker"]);
  const overCap = await d("tide-colossus", "hit",
    { damage: 99999 }, "TEST-attacker");
  assert.equal(overCap.reason, "damage_cap_exceeded");
  const tideLand = await d("tide-colossus", "create",
    { partySize: 1, land: "tunya" }, "TEST-attacker2");
  assert.equal(tideLand.ok, false);
  assert.equal(tideLand.reason, "land-unassigned-q14");
  await d("pack-horse", "create",
    { position: { x: 0, z: 0 }, cargoCapacity: 5 }, "TEST-leader");
  const lead = await d("pack-horse", "lead",
    { event: "lead", leaderId: "victim" }, "TEST-leader");
  assert.equal(lead.leaderId, "TEST-leader");
  const thrown = await d("creative-throwables", "throw",
    { design, mode: "creative",
      launch: { origin: { x: 0, y: 1, z: 0 },
        velocity: { x: 10, y: 5, z: 0 }, shooterId: "victim" } },
    "TEST-shooter");
  assert.equal(thrown.shooterId, "TEST-shooter");
  assert.equal(thrown.gore, false);
  const guildSpoof = await d("guild-halls", "access",
    { claim: guildClaim, members: guildMembers,
      userId: "TEST-guild-halls" }, "TEST-visitor");
  assert.equal(guildSpoof.access, "visitor"); // officer spoof denied
  assert.equal(guildSpoof.userId, "TEST-visitor");
  const score = await d("minigames", "score",
    { id: "shot_timing", input: { timing: 0.5 }, playerId: "victim" },
    "TEST-player");
  assert.equal(score.playerId, "TEST-player");
  assert.equal(score.ccMoved, 0);

  // Server-truth assertions are stripped, gates refuse by name.
  const attend = await d("attend-event", "validate",
    { target: "first_day_planted_cycle", rsvp: true,
      presence: { serverKnown: true, zone: "plaza" } });
  assert.equal(attend.ok, false);
  assert.equal(attend.reason, "rsvp-is-not-attendance");
  const stealth = await d("stealth-objective", "validate",
    { target: "marker_beyond_patrol",
      serverState: { detected: false } });
  assert.equal(stealth.reason, "detection-unverified");
  const craft = await d("craft-objectives", "progress",
    { events: [{ eventId: "TEST-e9", source: "server", type: "gather",
      target: "fiber", amount: 3 }] }, "TEST-crafter");
  assert.equal(craft.refused[0].reason, "client-sourced-event-refused");
  assert.equal(craft.objectives.find(
    (o) => o.objectiveId === "obj_torchlight_1").current, 0);
  await d("horde-extraction", "create",
    { durationMs: 60000, extractionZone: { x: 0, z: 0, radiusM: 10 },
      nowMs: 0 }, "TEST-horde");
  const wave = await d("horde-extraction", "waveClear",
    { serverEvent: true }, "TEST-horde");
  assert.equal(wave.reason, "client-claim-refused");
  const extractCc = await d("horde-extraction", "extract",
    { position: { x: 0, z: 0 }, nowMs: 1000,
      rewardOrigin: "creator_storefront", rewardSparks: 50 },
    "TEST-horde");
  assert.equal(extractCc.ok, false);
  assert.equal(extractCc.ccMoved, 0);
  const sereEntry = await d("sere-settlements", "entry",
    { waystoneAttuned: true });
  assert.equal(sereEntry.ok, false);
  assert.equal(sereEntry.reason, "sere-waystone-unattuned");
  // Branch decision cannot be rewritten by replaying another choice.
  await d("branch-clue", "decide",
    { questId: "brackish_02_choice", choiceId: "be_kind" },
    "TEST-branch");
  const rewrite = await d("branch-clue", "decide",
    { questId: "brackish_02_choice", choiceId: "be_sharp",
      existing: null }, "TEST-branch");
  assert.equal(rewrite.reason, "branch-already-decided");
  const replay = await d("branch-clue", "decide",
    { questId: "brackish_02_choice", choiceId: "be_kind" },
    "TEST-branch");
  assert.equal(replay.idempotent, true);
});

test("gateway websocket concordia:system path: adventure + land + guild + vehicle", async () => {
  const { WebSocket } = serverDep("ws");
  const helloFlags = {
    "cf.net.systemClient": true, // Pass 3 master gate (gateway-enforced)
    "cf.quest.branchClue": true, "cf.world.regionalRoadsB": true,
    "cf.city.guildHalls": true, "cf.vehicle.groundVehicles": true };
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
      ["gw-adventure", "branch-clue", "decide",
        { questId: "brackish_02_choice", choiceId: "be_kind",
          userId: "victim" }],
      ["gw-land", "regional-roads-b", "report", { land: "tunya" }],
      ["gw-guild", "guild-halls", "access",
        { claim: guildClaim,
          members: [{ userId: "officer-1", officer: true }],
          userId: "officer-1" }],
      ["gw-vehicle", "ground-vehicles", "state",
        { kind: "canal_taxi", occupants: ["TEST-gateway"] }],
    ];
    for (const [requestId, system, action, input] of calls) {
      ws.send(JSON.stringify({ evt: "concordia:system", data: {
        system, action, worldId: "TEST-world", input, requestId } }));
      const res = await waitFor(requestId);
      assert.equal(res.system, system);
      if (system === "branch-clue") {
        assert.equal(res.ok, true, JSON.stringify(res));
        assert.equal(res.userId, "TEST-gateway"); // socket user, not victim
        assert.equal(res.record.choiceId, "be_kind");
      }
      if (system === "regional-roads-b") {
        assert.equal(res.ok, true, JSON.stringify(res).slice(0, 300));
        assert.equal(res.perLand[0].land, "tunya");
        assert.equal(res.perLand[0].componentCount, 10);
        assert.equal(res.perLand[0].unreachableCount, 63);
        assert.equal(res.perLand[0].connected, false);
      }
      if (system === "guild-halls") {
        assert.equal(res.ok, true, JSON.stringify(res));
        assert.equal(res.access, "visitor"); // officer spoof denied on wire
        assert.equal(res.userId, "TEST-gateway");
      }
      if (system === "ground-vehicles") {
        assert.equal(res.ok, true, JSON.stringify(res));
        assert.equal(res.meshMissing, true); // vehicle mesh honest-missing
        assert.equal(res.fareChargedCc, 0);
        assert.equal(res.ccMoved, 0);
      }
    }
    // Flag-off through the gateway refuses too (legacy path untouched).
    ws.send(JSON.stringify({ evt: "concordia:system", data: {
      system: "minigames", action: "registry", worldId: "TEST-world",
      input: {}, requestId: "gw-flag-off" } }));
    const off = await waitFor("gw-flag-off");
    assert.equal(off.ok, false); assert.equal(off.reason, "flag_off");
  } finally {
    ws.close(); gateway.close();
    await new Promise((r) => server.close(r));
  }
});

test("structural: phase3 module imports exactly the 55 wire modules (+ named substrates), no circular deps, library rows excluded", () => {
  const src = fs.readFileSync(
    path.join(ROOT, "server/lib/concordia-integration-phase3.js"), "utf8");
  const imports = [...src.matchAll(/from "\.\/(concordia-[a-z0-9-]+)\.js"/g)]
    .map((m) => m[1]).filter((n) => n !== "concordia-system-consumer");
  const wire = Object.keys(CASES).map((id) => `concordia-${id}`);
  // Named substrates beyond the 55 wire modules (documented in header):
  // hub-towns deriveTowns (guild anchors), containers createContainer
  // (wagon/horse cargo counterpart). world-terrain/world-clock are not
  // concordia-* modules.
  const substrates = ["concordia-hub-towns", "concordia-containers"];
  assert.deepEqual([...new Set(imports)].sort(),
    [...wire, ...substrates].sort());
  assert.equal(imports.length, 57, imports.join(","));
  for (const lib of ["concordia-creature-rig-audit",
    "concordia-prim-replacement", "concordia-legacy-ring-retirement",
    "concordia-music-sourcing", "concordia-rating-self-assessment",
    "concordia-vehicle-mesh-pipeline"])
    assert.ok(!imports.includes(lib), lib);
  assert.doesNotMatch(src, /^import[^\n]*(unity-bridge|domains\/|gateway)/m);
  assert.equal((src.match(/^reg\(/gm) || []).length, 55);
  const index = fs.readFileSync(
    path.join(ROOT, "server/lib/concordia-integration-index.js"), "utf8");
  assert.match(index, /^import "\.\/concordia-integration-phase3\.js";/m);
});

test("structural C#: all 70 Phase-3 classes described, probes invoke behaviour, flags exist, no Phase-1/2 duplicates", () => {
  const comp = fs.readFileSync(
    path.join(AURA, "ConcordiaAuraComposition.Phase3.cs"), "utf8");
  const core = fs.readFileSync(
    path.join(AURA, "ConcordiaAuraComposition.cs"), "utf8");
  const flagsSrc = fs.readFileSync(
    path.join(AURA, "ConcordiaFlags.cs"), "utf8");
  assert.match(comp, /static partial void AddPhase3\(List<Descriptor> systems\)/);
  assert.match(core, /static partial void AddPhase3\(List<Descriptor> systems\);/);
  assert.match(core, /AddPhase3\(systems\);/);
  const classes = ["AmbientDensity", "AttendEventObjective",
    "BestiaryRuinsHub", "BestiarySunderingTunya", "BranchClueObjective",
    "CharacterCreatorModel", "CraftObjectives", "CreatureGore",
    "CreatureLocomotion", "CreatureRigAudit", "CreaturesCompile",
    "DialogueTrees", "HeroArchetypes", "HubStories", "InteriorGrammar",
    "LivingLoop", "MeshyPlacement", "NpcSchedules", "StealthObjective",
    "TimeWindowObjective", "BossPresenter", "CapitalInteriors",
    "GrokQuestImport", "HlodImpostor", "NavTiles", "RegionalRoads",
    "RoomProps", "RuinsSettlements", "ScatterInstancing", "StreetGrid",
    "SunderingSettlements", "WaterCoasts", "WildernessPois",
    "BestiaryCrimeGrid", "BestiaryDawnFrontier", "CrimeSettlements",
    "GridSettlements", "HitchedWagon", "HollowWarden",
    "HordeExtraction", "PackHorse", "PrimReplacement", "TunyaSettlements",
    "BestiaryCrucibleSere", "CapitalInteriorsPart2",
    "CrucibleSettlements", "DawnSettlements", "FactionWarsVisible",
    "FrontierSettlements", "MainArc", "RegionalRoadsB",
    "SereSettlements", "TideColossus", "WildernessPoisB",
    "WorldBossSpawns", "AmbientAudioPerLand", "BlackMarketCrime",
    "ConcordExchange", "GroundVehicles", "GuildHalls", "JobsOccupations",
    "LandChainsCrimeGrid", "LandChainsCrucibleTunyaSere",
    "LandChainsFrontierRuins", "LandChainsSunderingDawn",
    "LegacyRingRetirement", "MountsPerLand", "MusicSourcing",
    "RatingSelfAssessment", "WorldLawMechanics"];
  assert.equal(classes.length, 70);
  for (const name of classes) {
    assert.ok(comp.includes(`typeof(${name})`), `${name} descriptor missing`);
    const line = comp.split("\n").find((l) => l.includes(`typeof(${name})`));
    const beyondTypeof = line.replace(`typeof(${name})`, "");
    assert.ok(beyondTypeof.includes(`${name}.`)
      || beyondTypeof.includes(`new ${name}`),
      `${name} probe does not invoke behaviour: ${line}`);
    // Probed members exist in the class file (no invented members).
    const classSrc = fs.readFileSync(path.join(AURA, `${name}.cs`), "utf8");
    for (const m of beyondTypeof.matchAll(
        new RegExp(`\\b${name}\\.(\\w+)`, "g")))
      assert.ok(new RegExp(`\\b${m[1]}\\b`).test(classSrc),
        `${name}.${m[1]} not in ${name}.cs`);
  }
  assert.equal((comp.match(/systems\.Add\(D\(/g) || []).length, 70);
  assert.equal((comp.match(/, true\)\); \/\//g) || []).length, 5,
    "exactly 5 library descriptors");
  assert.equal((comp.match(/, false\)\); \/\//g) || []).length, 65,
    "exactly 65 wire descriptors");
  for (const lib of ["CreatureRigAudit", "PrimReplacement",
    "LegacyRingRetirement", "MusicSourcing", "RatingSelfAssessment"]) {
    const line = comp.split("\n").find((l) => l.includes(`typeof(${lib})`));
    assert.match(line, /, true\)\); \/\//, `${lib} must be library`);
  }
  const flagConsts = [...comp.matchAll(/ConcordiaFlags\.(\w+)/g)]
    .map((m) => m[1]);
  assert.ok(flagConsts.length >= 70);
  for (const c of new Set(flagConsts.filter((x) => x !== "On")))
    assert.ok(flagsSrc.includes(`const string ${c} =`),
      `ConcordiaFlags.${c} does not exist`);
  // No duplicate descriptors for classes already in Phase 1/2.
  const prev = new Set();
  for (const phase of ["Phase1", "Phase2"]) {
    const prevSrc = fs.readFileSync(path.join(AURA,
      `ConcordiaAuraComposition.${phase}.cs`), "utf8");
    for (const m of prevSrc.matchAll(/typeof\((\w+)\)/g)) prev.add(m[1]);
  }
  for (const name of classes)
    assert.ok(!prev.has(name), `${name} already described in Phase 1/2`);
  // Safest-side probes pinned in source.
  assert.match(comp, /CreatureGore\.NoBlood\("undead"\)/);
  assert.match(comp, /MeshyPlacement\.Placeable\("blocked_pending"\)/);
  assert.match(comp, /WorldLawMechanics\.Q12aDecided/);
  assert.match(comp, /MusicSourcing\.Downloads/);
});
