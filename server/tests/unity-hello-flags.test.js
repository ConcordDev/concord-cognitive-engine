// server/tests/unity-hello-flags.test.js
//
// P0-20 (MST-W3-11) — the ConcordiaFlags hello advertisement, pinned
// against the REAL gateways:
//   1. the Unity mount's hello carries `flags` — the advertised cf.* set —
//      on BOTH hello sites (post-auth and the idempotent re-auth ack);
//   2. the Godot mount's hello carries NO flags key on either site — the
//      shared gateway must stay byte-identical for the client that passes
//      no flag provider;
//   3. getConcordiaHelloFlags returns a fresh copy of the frozen set.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import { mountGodotGateway } from "../lib/godot-gateway.js";
import { mountUnityGateway, getConcordiaHelloFlags, CONCORDIA_HELLO_FLAGS } from "../lib/unity-bridge.js";

const EXPECTED_FLAGS = {
  "cf.anim.locomotionPolish": true,
  "cf.ui.settingsTabs": false,
  "cf.mature": false,
  "cf.combat.serverAuthority": false,
  "cf.net.livingHub": true,
  "cf.save.serverFirst": false,
  "cf.save.autosave": false,
  "cf.save.playerState": false,
  "cf.econ.vendors": false,
  "cf.econ.stores": false,
  "cf.mmo.hud": false,
  "cf.mmo.resume": false,
  "cf.mmo.singleStream": false,
  // Batch 3 (M1 foundation) — all default OFF:
  "cf.quality.profiles": false,
  "cf.world.cells": false,
  "cf.world.addressables": false,
  "cf.anim.jumpFallLand": false,
  "cf.anim.crouch": false,
  "cf.anim.swim": false,
  "cf.anim.social": false,
  "cf.anim.combat": false,
  "cf.perf.probe": false,
  "cf.combat.stamina": false,
  "cf.combat.oneHitPerSwing": false,
  "cf.combat.unifiedTarget": false,
  "cf.audio.footsteps": false,
  "cf.anim.npcJobs": false,
  "cf.anim.weaponSets": false,
  "cf.world.weather": false,
  "cf.world.dayNight": false,
  "cf.input.gamepadLook": false,
  "cf.feel.shakeSettings": false,
  "cf.social.reportBlockMute": false, // MA-08
  "cf.mature.notice": false, // MA-11
  "cf.combat.projectiles": false, // SY-C25
  "cf.combat.attackTokens": false, // SY-C23
  "cf.combat.archetypes": false, // SY-C22
  "cf.combat.eventConsumer": false, // SY-C21
  "cf.combat.stableHostileIds": false, // SY-C20
  "cf.combat.courtRefusal": false, // SY-C18
  "cf.hud.playerVitals": false, // SY-C16
  "cf.hud.damageNumbers": false, // SY-C15
  "cf.hud.enemyHealthBars": false, // SY-C14
  "cf.combat.aimAssist": false, // SY-C13
  "cf.combat.lockOn": false, // SY-C12
  "cf.feel.hitstop": false, // SY-C11
  "cf.combat.poise": false, // SY-C10
  "cf.combat.perilCounters": false, // SY-C09
  "cf.combat.parry": false, // SY-C08
  "cf.combat.blockArc": false, // SY-C07
  "cf.combat.weaponSwitch": false, // SY-C05
  "cf.net.restRetry": false, // SY-G05
  "cf.net.systemClient": false, // Pass 2 client master gate
  "cf.gear.inventoryModel": false, // SY-G01
  "cf.gear.equipmentSlots": false, // SY-G03
  "cf.gear.tooltips": false, // SY-G04
  "cf.gear.inventorySync": false, // SY-G06
  "cf.gear.containers": false, // SY-G08
  "cf.gear.forgePanel": false, // SY-G09
  "cf.gear.craftPath": false, // SY-G10
  "cf.gear.gatheringNodes": false, // SY-G13
  "cf.gear.cooking": false, // SY-G14
  "cf.quest.journal": false, // AD-A02
  "cf.quest.tracker": false, // AD-A03
  "cf.quest.giverMarkers": false, // AD-A04
  "cf.quest.sync": false, // AD-A05
  "cf.quest.authority": false, // AD-01
  "cf.quest.defeat": false, // AD-A13
  "cf.quest.dialogue": false, // AD-A21
  "cf.loot.identity": false, // SY-09
  "cf.loot.drops": false, // SY-C35
  "cf.loot.pickup": false, // SY-G07
  "cf.creative.conkayBridge": false, // CI-08
  "cf.combat.firearms": false, // SY-C36
  "cf.combat.spellcasting": false, // SY-C37
  "cf.creative.gunsmithingBench": false, // SY-G11
  "cf.creative.spellcraftingDesk": false, // SY-G12
  "cf.mature.ragdolls": false, // MA-05
  "cf.mature.corpses": false, // MA-06
  "cf.mature.deathRespawn": false, // SY-C17
  "cf.combat.skillSheetCounts": false, // SY-C38
  "cf.anim.validationPass": false, // AN-F24
  "cf.mature.courtHubGoreGuard": false, // MA-10
  "cf.core.contentPacks": false, // SY-01
  "cf.combat.unifiedDefense": false, // SY-10
  "cf.core.tunyaSliceVerify": false, // SY-03
  "cf.audio.combatMixer": false, // AU-P04
  "cf.combat.weaponTrails": false, // AR-P02
  "cf.quest.observeObjective": false, // AD-A06
  "cf.quest.relicAnyOfTravel": false, // AD-A07
  "cf.play.progressionSlot": false, // AD-A32
  "cf.ui.colorblindPalettes": false, // AU-P13
  "cf.hub.organicPlacement": false, // CP-06
  "cf.hub.hubkitFamilies": false, // CP-08
  "cf.hub.metro": false, // WF-W02
  "cf.hub.crownRoads": false, // WF-W11
  "cf.hub.gateTransition": false, // WF-12
  "cf.hub.travelBook": false, // WF-W30
  "cf.hub.marketPlaza": false, // CP-W03
  "cf.hub.academyObservatory": false, // CP-W04
  "cf.hub.industrialDistricts": false, // CP-W05
  "cf.hub.zones": false, // CP-W06
  "cf.hub.towns": false, // CP-W07
  "cf.hub.worldMap": false, // AU-W31
  "cf.assets.familyResolver": false, // AR-12
  "cf.anim.npcBodies": false, // AN-02
  "cf.anim.emotes": false, // AN-09
  "cf.perf.heapDownloadBudget": false, // PF-06
  "cf.perf.webgpuSpike": false, // PF-04
  "cf.perf.threadsSpike": false, // PF-05
  "cf.perf.rendererReduction": false, // PF-P08
  "cf.perf.skinnedLod": false, // PF-P09
  "cf.mature.woundStates": false, // MA-03
  "cf.economy.worldMarketSparks": false, // CI-02
  "cf.economy.servicesSparks": false, // CI-15
  "cf.economy.worldMarketScreen": false, // CI-G15
  "cf.economy.dualWalletHud": false, // CI-G16
  "cf.economy.dtuWorldObjects": false, // CI-05
  "cf.economy.evoAssetProvenance": false, // CI-06
  "cf.economy.spellbookDtu": false, // CI-07
  "cf.economy.housing": false, // CI-09
  "cf.economy.lensDistricts": false, // CI-11
  "cf.hud.caravanTrade": false, // SY-G17
  "cf.standing.panel": false, // AD-A25
  "cf.standing.effects": false, // AD-A26
  "cf.play.skillSheet": false, // AD-A31
  "cf.play.progressionPresentation": false, // SY-02
  "cf.audio.uiSounds": false, // AU-P05
  "cf.audio.subtitles": false, // AU-P12
  "cf.audio.reducedMotionAudit": false, // AU-P14
  "cf.quest.stealthTraverse": false, // AD-A08
  "cf.quest.timeWindow": false, // AD-A09
  "cf.quest.branchClue": false, // AD-A10
  "cf.quest.craftObjectives": false, // AD-A11
  "cf.quest.attendEvent": false, // AD-A12
  "cf.quest.hubStories": false, // AD-A16
  "cf.quest.dialogueTrees": false, // AD-A22
  "cf.world.npcSchedules": false, // AD-A23
  "cf.world.ambientDensity": false, // AD-A24
  "cf.world.livingLoop": false, // AD-02
  "cf.content.heroArchetypes": false, // CP-09
  "cf.play.characterCreator": false, // AU-04
  "cf.anim.creatureRigAudit": false, // AN-06
  "cf.anim.creatureLocomotion": false, // AN-F20
  "cf.mature.creatureGore": false, // MA-07
  "cf.content.meshyPlacement": false, // CP-07
  "cf.content.creaturesCompile": false, // CP-05
  "cf.play.bestiaryRuinsHub": false, // SY-C26
  "cf.play.bestiarySunderingTunya": false, // SY-C27
  "cf.content.interiorGrammar": false, // CP-INT-01
  "cf.content.ruinsSettlements": false, // CP-W12
  "cf.content.sunderingSettlements": false, // CP-W13
  "cf.content.roomProps": false, // CP-INT-02
  "cf.content.capitalInteriors": false, // CP-W21
  "cf.world.hlodImpostor": false, // WF-06
  "cf.world.scatterInstancing": false, // WF-07
  "cf.world.navTiles": false, // WF-08
  "cf.world.waterCoasts": false, // WF-11
  "cf.world.streetGrid": false, // WF-W23
  "cf.world.regionalRoads": false, // WF-W24
  "cf.content.grokQuestImport": false, // CP-04
  "cf.content.activityDensity": false, // CP-10
  "cf.content.wildernessPois": false, // CP-W26
  "cf.hud.bossPresenter": false, // SY-C31
  "cf.combat.hollowWarden": false, // SY-C32
  "cf.play.dungeonHold": false, // AD-A29
  "cf.play.hordeExtraction": false, // AD-A30
  "cf.world.packHorse": false, // SY-W33
  "cf.world.hitchedWagon": false, // SY-W34
  "cf.creative.throwables": false, // SY-04
  "cf.content.tunyaSettlements": false, // CP-W14
  "cf.content.crimeSettlements": false, // CP-W15
  "cf.content.gridSettlements": false, // CP-W16
  "cf.play.bestiaryCrimeGrid": false, // SY-C28
  "cf.play.bestiaryDawnFrontier": false, // SY-C29
  "cf.assets.primReplacement": false, // AR-14
  "cf.content.frontierSettlements": false, // CP-W17
  "cf.content.dawnSettlements": false, // CP-W18
  "cf.content.crucibleSettlements": false, // CP-W19
  "cf.content.sereSettlements": false, // CP-W20
  "cf.content.capitalInteriorsPart2": false, // CP-W22
  "cf.content.wildernessPoisB": false, // CP-W27
  "cf.world.regionalRoadsB": false, // WF-W25
  "cf.play.bestiaryCrucibleSere": false, // SY-C30
  "cf.combat.tideColossus": false, // SY-C33
  "cf.play.worldBossSpawns": false, // SY-C34
  "cf.quest.mainArc": false, // AD-06
  "cf.play.crimeHeat": false, // AD-A27
  "cf.play.factionWarsVisible": false, // AD-A28
  "cf.quest.frontierRuinsChains": false, // AD-A17
  "cf.quest.crimeGridChains": false, // AD-A18
  "cf.quest.sunderingDawnChains": false, // AD-A19
  "cf.quest.crucibleTunyaSereChains": false, // AD-A20
  "cf.city.guildHalls": false, // CI-10
  "cf.city.streamScreens": false, // CI-12
  "cf.city.minigames": false, // CI-13
  "cf.economy.concordExchange": false, // CI-16
  "cf.economy.blackMarketCrime": false, // CI-14
  "cf.mature.ratingSelfAssessment": false, // MA-09
  "cf.audio.ambientPerLand": false, // AU-P06
  "cf.audio.musicSourcing": false, // AU-01
  "cf.world.legacyRingRetirement": false, // WF-13
  "cf.vehicle.meshPipeline": false, // SY-06
  "cf.vehicle.groundVehicles": false, // SY-W35
  "cf.vehicle.mountsPerLand": false, // SY-05
  "cf.world.jobsOccupations": false, // SY-07
  "cf.world.worldLawMechanics": false, // SY-08
  "cf.net.aoiInterest": false, // WF-09
  "cf.net.movementAuthority": false, // WF-10
  "cf.net.remotePlayers": false, // MU-M02
  "cf.ui.nameplates": false, // MU-M03
  "cf.combat.remotePresentation": false, // MU-M04
  "cf.social.chatPanel": false, // MU-M05
  "cf.social.partyInvite": false, // MU-M06
  "cf.ui.partyHud": false, // MU-M07
  "cf.net.presenceVisibility": false, // MU-M09
  "cf.net.loadBots": false, // MU-01
  "cf.net.antiCheat": false, // MU-02
  "cf.social.partyDungeon": false, // MU-M08
  "cf.net.twoClientTest": false, // MU-M10
  "cf.net.overflowInstances": false, // MU-05
  "cf.net.gate6Checklist": false, // GATE-6
  "cf.content.companionsContent": false, // CP-11
  "cf.content.raidRoster": false, // CP-12
  "cf.play.dungeonRoster": false, // AD-03
  "cf.play.raids": false, // AD-04
  "cf.play.companions": false, // AD-05
  "cf.perf.cloudStreamingSpike": false, // PF-08
  "cf.ui.localization": false, // AU-02
  "cf.ui.accessibilityAudit": false, // AU-03
};

const stubDeps = {
  verifyToken: async (token) => (token === "good" ? { userId: "u-flagtest" } : null),
  getUser: async (id) => ({ id, username: "flagtester" }),
  heartbeatMs: 60000,
  authTimeoutMs: 5000,
};

function helloRoundTrip(port, path) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    const hellos = [];
    const timer = setTimeout(() => reject(new Error(`timed out waiting for hellos on ${path}`)), 8000);
    ws.on("open", () => ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } })));
    ws.on("message", (buf) => {
      let msg;
      try { msg = JSON.parse(buf.toString()); } catch { return; }
      if (msg.evt !== "hello") return;
      hellos.push(msg.data);
      if (hellos.length === 1) {
        // Second auth exercises the idempotent re-auth hello site.
        ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } }));
      } else {
        clearTimeout(timer);
        ws.close();
        resolve(hellos);
      }
    });
    ws.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

test("P0-20 hello flags: unity advertises, godot stays byte-identical", async (t) => {
  const server = http.createServer();
  const godot = mountGodotGateway(server, { ...stubDeps });
  const unity = mountUnityGateway(server, { ...stubDeps });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    const unityHellos = await helloRoundTrip(port, "/unity-ws");
    assert.equal(unityHellos.length, 2);
    for (const data of unityHellos) {
      assert.equal(data.userId, "u-flagtest");
      assert.deepEqual(data.flags, EXPECTED_FLAGS);
    }

    const godotHellos = await helloRoundTrip(port, "/godot-ws");
    assert.equal(godotHellos.length, 2);
    for (const data of godotHellos) {
      assert.equal(data.userId, "u-flagtest");
      assert.ok(!("flags" in data), "godot hello must not carry a flags key");
    }
  } finally {
    try { unity.close?.(); } catch { /* already closed */ }
    try { godot.close?.(); } catch { /* already closed */ }
    await new Promise((r) => server.close(r));
  }
});

test("P0-20 advertised set: a fresh copy of the frozen record", () => {
  assert.deepEqual({ ...CONCORDIA_HELLO_FLAGS }, EXPECTED_FLAGS);
  const copy = getConcordiaHelloFlags();
  assert.deepEqual(copy, EXPECTED_FLAGS);
  copy["cf.mature"] = true;
  assert.equal(CONCORDIA_HELLO_FLAGS["cf.mature"], false);
  assert.equal(getConcordiaHelloFlags()["cf.mature"], false);
});

test("P0-20 batch-1 flags: env override flips only named flags, invalid values ignored", () => {
  const prev = { ...process.env };
  try {
    process.env.CONCORDIA_FF_SAVE_SERVER_FIRST = "1";
    process.env.CONCORDIA_FF_SAVE_AUTOSAVE = "true";
    process.env.CONCORDIA_FF_COMBAT_SERVER_AUTHORITY = "banana";
    const flags = getConcordiaHelloFlags();
    assert.equal(flags["cf.save.serverFirst"], true);
    assert.equal(flags["cf.save.autosave"], true);
    assert.equal(flags["cf.combat.serverAuthority"], false);
    assert.equal(flags["cf.net.livingHub"], true);
    // Frozen defaults never mutate via env.
    assert.equal(CONCORDIA_HELLO_FLAGS["cf.save.serverFirst"], false);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
    Object.assign(process.env, prev);
  }
});
