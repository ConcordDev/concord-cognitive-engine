// server/lib/unity-bridge.js
//
// Unity WebGL bridge — adds Unity as a third client alongside Three.js and Godot.
// All three clients render the SAME scene from the SAME descriptor.
//
// Unity Asset Store provides "out of the box" assets via the Standard Assets package
// (cross-platform essentials: First Person Controller, Camera, etc.) plus the
// Asset Store package downloads that ship as .unitypackage files (which can be
// extracted to standard asset formats). Unity also uses the same GLB/glTF 2.0
// format that Three.js and Godot use, so assets downloaded for one client work
// across all three.
//
// This module extends godot-gateway.js with Unity-specific message envelope
// support, adds a Unity scene descriptor, and wires Unity WebGL build hooks
// so the same hub can serve Three.js, Godot, AND Unity clients from one
// /godot-ws endpoint (renamed to /multi-ws in spirit; alias preserved).

import { mountGodotGateway } from './godot-gateway.js';
import { matureEligible } from './concordia-mature.js'; // MA-01

function isLoopback(addr) {
  const a = String(addr || "");
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

export const UNITY_MESSAGE_TYPES = {
  CLIENT_HELLO: 'unity:hello',
  SCENE_REQUEST: 'unity:scene:request',
  SCENE_DATA: 'unity:scene:data',
  ASSET_REQUEST: 'unity:asset:request',
  ASSET_DATA: 'unity:asset:data',
  PLAYER_MOVE: 'unity:player:move',
  PLAYER_MOVE_ACK: 'unity:player:move:ack',
  PLAYER_MOVE_NACK: 'unity:player:move:nack',
  COMBAT: 'unity:combat:attack',
  PORTAL_ENTER: 'unity:portal:enter',
  PORTAL_EXIT: 'unity:portal:exit',
};

/**
 * The Concordia client flags this server advertises in the Unity hello
 * (MST-W3-11 P0-20). The client's ConcordiaFlags registry resolves a flag
 * as: server-advertised value, else local value, else off — so this set is
 * the operator's override layer, and it names every cf.* flag of record:
 * cf.anim.locomotionPolish (P0-13), cf.ui.settingsTabs (P0-11), cf.mature
 * (MA-01), cf.combat.serverAuthority (P0-14), cf.net.livingHub (P0-15),
 * cf.save.serverFirst (P0-21), cf.save.autosave (P0-25). Batch-1 flags
 * ship default OFF; an operator flips one per-deployment via its
 * CONCORDIA_FF_* env var (1/true/on or 0/false/off; anything else is
 * ignored, never guessed). The Godot mount passes no flag provider, so
 * the Godot hello is unchanged.
 */
export const CONCORDIA_HELLO_FLAGS = Object.freeze({
  'cf.anim.locomotionPolish': true,
  'cf.ui.settingsTabs': false,
  'cf.mature': false,
  'cf.combat.serverAuthority': false,
  'cf.net.livingHub': true, // landed live; kill-switch
  'cf.save.serverFirst': false,
  'cf.save.autosave': false,
  'cf.save.playerState': false, // P0-23, FF_PLAYER_STATE
  'cf.econ.vendors': false, // CI-03 hub NPC vendor panel/catalog
  'cf.econ.stores': false, // CI-04 creator storefronts (record-only while money off)
  'cf.mmo.hud': false, // MU-M01 connection status HUD
  'cf.mmo.resume': false, // MU-06 reconnect + session resume
  'cf.mmo.singleStream': false, // MU-04 single position stream per user
  'cf.quality.profiles': false, // PF-02 quality profiles
  'cf.world.cells': false, // WF-03 terrain tiles / world cells
  'cf.world.addressables': false, // WF-04 addressables remote catalogs
  'cf.anim.jumpFallLand': false, // AN-F05 jump/fall/land
  'cf.anim.crouch': false, // AN-F06 crouch
  'cf.anim.swim': false, // AN-F07 swim
  'cf.anim.social': false, // AN-F17 interact clips
  'cf.anim.combat': false, // AN-F09 action clip sync
  'cf.perf.probe': false, // PF-01 perf probe
  'cf.combat.stamina': false, // SY-C06 stamina model
  'cf.combat.oneHitPerSwing': false, // SY-C02 one hit per target per swing
  'cf.combat.unifiedTarget': false, // SY-C01 unified combat target
  'cf.audio.footsteps': false, // AU-P03 footsteps by surface
  'cf.anim.npcJobs': false, // AN-F19 NPC job animations
  'cf.anim.weaponSets': false, // AN-08 magic/firearm clip sets
  'cf.world.weather': false, // AR-W29 weather
  'cf.world.dayNight': false, // AR-W28 day/night
  'cf.input.gamepadLook': false, // AN-F23 gamepad look curves
  'cf.feel.shakeSettings': false, // AN-F22 shake respects settings
  'cf.social.reportBlockMute': false, // MA-08 in-world report/block/mute
  'cf.mature.notice': false, // MA-11 first-launch mature notice
  'cf.combat.projectiles': false, // SY-C25 ranged projectiles
  'cf.combat.attackTokens': false, // SY-C23 attack tokens
  'cf.combat.archetypes': false, // SY-C22 enemy archetype framework
  'cf.combat.eventConsumer': false, // SY-C21 combat event consumer
  'cf.combat.stableHostileIds': false, // SY-C20 stable hostile ids
  'cf.combat.courtRefusal': false, // SY-C18 Court refusal regression
  'cf.hud.playerVitals': false, // SY-C16 player vitals
  'cf.hud.damageNumbers': false, // SY-C15 damage numbers
  'cf.hud.enemyHealthBars': false, // SY-C14 enemy health bars
  'cf.combat.aimAssist': false, // SY-C13 soft aim assist
  'cf.combat.lockOn': false, // SY-C12 lock-on
  'cf.feel.hitstop': false, // SY-C11 hitstop + impact
  'cf.combat.poise': false, // SY-C10 enemy poise + stagger
  'cf.combat.perilCounters': false, // SY-C09 peril counters + perfect dodge
  'cf.combat.parry': false, // SY-C08 parry to riposte
  'cf.combat.blockArc': false, // SY-C07 block frontal arc
  'cf.combat.weaponSwitch': false, // SY-C05 weapon switching
  'cf.net.restRetry': false, // SY-G05 REST helper retry/offline policy
  'cf.net.systemClient': false, // Pass2 Unity concordia:system client master gate
  'cf.gear.inventoryModel': false, // SY-G01 inventory model
  'cf.gear.equipmentSlots': false, // SY-G03 equipment slots
  'cf.gear.tooltips': false, // SY-G04 tooltips + affixes
  'cf.gear.inventorySync': false, // SY-G06 server inventory sync
  'cf.gear.containers': false, // SY-G08 containers
  'cf.gear.forgePanel': false, // SY-G09 forge/fabrication panel
  'cf.gear.craftPath': false, // SY-G10 server craft path
  'cf.gear.gatheringNodes': false, // SY-G13 gathering nodes (all lands)
  'cf.gear.cooking': false, // SY-G14 cooking
  'cf.quest.journal': false, // AD-A02 quest journal
  'cf.quest.tracker': false, // AD-A03 tracker + waypoints
  'cf.quest.giverMarkers': false, // AD-A04 quest givers marked
  'cf.quest.sync': false, // AD-A05 server quest sync
  'cf.quest.authority': false, // AD-01 quest authority unification
  'cf.quest.defeat': false, // AD-A13 defeat (server-confirmed)
  'cf.quest.dialogue': false, // AD-A21 dialogue panel
  'cf.loot.identity': false, // SY-09 loot identity
  'cf.loot.drops': false, // SY-C35 loot drops (server only)
  'cf.loot.pickup': false, // SY-G07 loot pickup to inventory
  'cf.creative.conkayBridge': false, // CI-08 ConKay Creative-mode bridge
  'cf.combat.firearms': false, // SY-C36 Firearms (Creative-mode items)
  'cf.combat.spellcasting': false, // SY-C37 Spellcasting
  'cf.creative.gunsmithingBench': false, // SY-G11 Gunsmithing bench (Creative mode)
  'cf.creative.spellcraftingDesk': false, // SY-G12 Spellcrafting desk
  'cf.mature.ragdolls': false, // MA-05 Ragdolls (mature-gated)
  'cf.mature.corpses': false, // MA-06 Death presentation + corpses
  'cf.mature.deathRespawn': false, // SY-C17 Death & respawn flow (mature)
  'cf.combat.skillSheetCounts': false, // SY-C38 Combat counts on skill sheet
  'cf.anim.validationPass': false, // AN-F24 Animation validation pass
  'cf.mature.courtHubGoreGuard': false, // MA-10 Court/Hub gore regression
  'cf.core.contentPacks': false, // SY-01 GameplayCore content packs
  'cf.combat.unifiedDefense': false, // SY-10 Retire CombatDefenseEvaluator
  'cf.core.tunyaSliceVerify': false, // SY-03 Tunya Golden Slice runtime re-verify
  'cf.audio.combatMixer': false, // AU-P04 Combat audio + mixer
  'cf.combat.weaponTrails': false, // AR-P02 Weapon trails
  'cf.quest.observeObjective': false, // AD-A06 Observe objective
  'cf.quest.relicAnyOfTravel': false, // AD-A07 Relic / any_of / travel objectives
  'cf.play.progressionSlot': false, // AD-A32 Progression slot (Play check)
  'cf.ui.colorblindPalettes': false, // AU-P13 Colorblind palettes
  'cf.hub.organicPlacement': false, // CP-06 Organic placement tables (125)
  'cf.hub.hubkitFamilies': false, // CP-08 HubKit family classification
  'cf.hub.metro': false, // WF-W02 Hub metro from server layout
  'cf.hub.crownRoads': false, // WF-W11 Crown Roads + wayposts
  'cf.hub.gateTransition': false, // WF-12 Gate transition + Sere waystone
  'cf.hub.travelBook': false, // WF-W30 Discovered gates + TravelBook
  'cf.hub.marketPlaza': false, // CP-W03 Market + plaza districts (stalls, storefront anchors)
  'cf.hub.academyObservatory': false, // CP-W04 Academy + observatory districts
  'cf.hub.industrialDistricts': false, // CP-W05 Industrial + riverside + landing + forge + Creative bench
  'cf.hub.zones': false, // CP-W06 Hub zones
  'cf.hub.towns': false, // CP-W07 Hub towns (4) with district roles
  'cf.hub.worldMap': false, // AU-W31 World map + minimap markers
  'cf.assets.familyResolver': false, // AR-12 One family resolver
  'cf.anim.npcBodies': false, // AN-02 Mixamo characters to NPC bodies
  'cf.anim.emotes': false, // AN-09 Social / emotes
  'cf.perf.heapDownloadBudget': false, // PF-06 Heap + download budget
  'cf.perf.webgpuSpike': false, // PF-04 WebGPU spike
  'cf.perf.threadsSpike': false, // PF-05 Threads spike (COOP/COEP)
  'cf.perf.rendererReduction': false, // PF-P08 Renderer reduction
  'cf.perf.skinnedLod': false, // PF-P09 Skinned NPC LOD + animator culling
  'cf.mature.woundStates': false, // MA-03 Wound states
  'cf.economy.worldMarketSparks': false, // CI-02 World market to Sparks
  'cf.economy.servicesSparks': false, // CI-15 Services/repair/rewards to Sparks
  'cf.economy.worldMarketScreen': false, // CI-G15 World market screen (Sparks)
  'cf.economy.dualWalletHud': false, // CI-G16 Dual wallet HUD
  'cf.economy.dtuWorldObjects': false, // CI-05 DTUs as in-world objects
  'cf.economy.evoAssetProvenance': false, // CI-06 Crafted/looted to evo-asset
  'cf.economy.spellbookDtu': false, // CI-07 Spell-book DTU publish/sell/use
  'cf.economy.housing': false, // CI-09 Housing
  'cf.economy.lensDistricts': false, // CI-11 Lens districts + portals
  'cf.hud.caravanTrade': false, // SY-G17 Caravans and trade HUD
  'cf.standing.panel': false, // AD-A25 Standing panel per country
  'cf.standing.effects': false, // AD-A26 Reputation effects
  'cf.play.skillSheet': false, // AD-A31 Skill sheet upgrade
  'cf.play.progressionPresentation': false, // SY-02 Progression presentation server-driven
  'cf.audio.uiSounds': false, // AU-P05 UI sounds
  'cf.audio.subtitles': false, // AU-P12 Subtitles + text scale
  'cf.audio.reducedMotionAudit': false, // AU-P14 Reduced-motion audit
  'cf.quest.stealthTraverse': false, // AD-A08 stealth_traverse objective
  'cf.quest.timeWindow': false, // AD-A09 time_window objective
  'cf.quest.branchClue': false, // AD-A10 branch_decision + perceive_clue
  'cf.quest.craftObjectives': false, // AD-A11 craft/cook/consume/gather objectives
  'cf.quest.attendEvent': false, // AD-A12 attend_event objective
  'cf.quest.hubStories': false, // AD-A16 Hub stories
  'cf.quest.dialogueTrees': false, // AD-A22 Authored dialogue trees + S24
  'cf.world.npcSchedules': false, // AD-A23 NPC schedules S11
  'cf.world.ambientDensity': false, // AD-A24 Ambient life density
  'cf.world.livingLoop': false, // AD-02 Living loop generalized
  'cf.content.heroArchetypes': false, // CP-09 Hero archetypes + KayKit undead
  'cf.play.characterCreator': false, // AU-04 Character creator + HUD unification
  'cf.anim.creatureRigAudit': false, // AN-06 Creature rig audit + retarget
  'cf.anim.creatureLocomotion': false, // AN-F20 Creature locomotion families
  'cf.mature.creatureGore': false, // MA-07 Creature gore by family
  'cf.content.meshyPlacement': false, // CP-07 Meshy placement tables (66)
  'cf.content.creaturesCompile': false, // CP-05 Creatures/bosses to creatures.json + spawn tables
  'cf.play.bestiaryRuinsHub': false, // SY-C26 Ruins + Hub fauna bestiary
  'cf.play.bestiarySunderingTunya': false, // SY-C27 Sundering + Tunya bestiary
  'cf.content.interiorGrammar': false, // CP-INT-01 Interior room grammar S9
  'cf.content.ruinsSettlements': false, // CP-W12 Sovereign Ruins 6 settlements
  'cf.content.sunderingSettlements': false, // CP-W13 The Sundering 8 settlements
  'cf.content.roomProps': false, // CP-INT-02 Room props dressing (S10)
  'cf.content.capitalInteriors': false, // CP-W21 Interiors, capitals part 1 (S8)
  'cf.world.hlodImpostor': false, // WF-06 HLOD + impostor bake
  'cf.world.scatterInstancing': false, // WF-07 GPU-instanced vegetation/scatter
  'cf.world.navTiles': false, // WF-08 Per-tile NavMesh
  'cf.world.waterCoasts': false, // WF-11 Water, rivers, coasts
  'cf.world.streetGrid': false, // WF-W23 Street-grid generator
  'cf.world.regionalRoads': false, // WF-W24 Regional roads (a)
  'cf.content.grokQuestImport': false, // CP-04 Grok side quests to quest content
  'cf.content.activityDensity': false, // CP-10 Activity density compiler
  'cf.content.wildernessPois': false, // CP-W26 Wilderness POIs (a)
  'cf.hud.bossPresenter': false, // SY-C31 Boss presenter + bar
  'cf.combat.hollowWarden': false, // SY-C32 The Hollow Warden
  'cf.play.dungeonHold': false, // AD-A29 Dungeon hold flow
  'cf.play.hordeExtraction': false, // AD-A30 Horde / extraction runs
  'cf.world.packHorse': false, // SY-W33 Pack horse (lead)
  'cf.world.hitchedWagon': false, // SY-W34 Hitched wagon
  'cf.creative.throwables': false, // SY-04 Explosives/throwables (Creative)
  'cf.content.tunyaSettlements': false, // CP-W14 Tunya: 12
  'cf.content.crimeSettlements': false, // CP-W15 Crime World: 7
  'cf.content.gridSettlements': false, // CP-W16 The Grid: 7
  'cf.play.bestiaryCrimeGrid': false, // SY-C28 Crime + Grid bestiary
  'cf.play.bestiaryDawnFrontier': false, // SY-C29 Dawn + Frontier bestiary
  'cf.assets.primReplacement': false, // AR-14 Replace continent prim Presents (S6)
  'cf.content.frontierSettlements': false, // CP-W17 The Frontier
  'cf.content.dawnSettlements': false, // CP-W18 The Permanent Dawn
  'cf.content.crucibleSettlements': false, // CP-W19 The Crucible
  'cf.content.sereSettlements': false, // CP-W20 Sere
  'cf.content.capitalInteriorsPart2': false, // CP-W22 Interiors part 2 + Seven Spokes Inn
  'cf.content.wildernessPoisB': false, // CP-W27 Wilderness POIs (b)
  'cf.world.regionalRoadsB': false, // WF-W25 Regional roads (b)
  'cf.play.bestiaryCrucibleSere': false, // SY-C30 Crucible + Sere bestiary
  'cf.combat.tideColossus': false, // SY-C33 Tide Colossus
  'cf.play.worldBossSpawns': false, // SY-C34 World boss spawns + Dawn nemesis
  'cf.quest.mainArc': false, // AD-06 Main arc completion (incl. Sere)
  'cf.play.crimeHeat': false, // AD-A27 Crime heat
  'cf.play.factionWarsVisible': false, // AD-A28 Faction wars visible
  'cf.quest.frontierRuinsChains': false, // AD-A17 Frontier + Ruins quest chains
  'cf.quest.crimeGridChains': false, // AD-A18 Crime + Grid quest chains
  'cf.quest.sunderingDawnChains': false, // AD-A19 Sundering + Dawn quest chains
  'cf.quest.crucibleTunyaSereChains': false, // AD-A20 Crucible + Tunya + Sere quest chains
  'cf.city.guildHalls': false, // CI-10 Guild halls
  'cf.city.streamScreens': false, // CI-12 City stream screens
  'cf.city.minigames': false, // CI-13 Minigames registry + state
  'cf.economy.concordExchange': false, // CI-16 Concord Exchange + lens marketplace
  'cf.economy.blackMarketCrime': false, // CI-14 Black market (Crime World)
  'cf.mature.ratingSelfAssessment': false, // MA-09 Rating self-assessment
  'cf.audio.ambientPerLand': false, // AU-P06 Ambient audio per land
  'cf.audio.musicSourcing': false, // AU-01 Music sourcing (no fake score)
  'cf.world.legacyRingRetirement': false, // WF-13 Legacy ring retirement path
  'cf.vehicle.meshPipeline': false, // SY-06 Vehicle meshes FLUX to TRELLIS pipeline
  'cf.vehicle.groundVehicles': false, // SY-W35 Ground vehicles
  'cf.vehicle.mountsPerLand': false, // SY-05 Mounts per land
  'cf.world.jobsOccupations': false, // SY-07 Jobs, occupations, world-sim surfaces
  'cf.world.worldLawMechanics': false, // SY-08 WorldLaw mechanics per land
  'cf.net.aoiInterest': false, // WF-09 Server interest management (AOI)
  'cf.net.movementAuthority': false, // WF-10 Server cell/terrain movement authority
  'cf.net.remotePlayers': false, // MU-M02 Remote players
  'cf.ui.nameplates': false, // MU-M03 Nameplates + report/block menu
  'cf.combat.remotePresentation': false, // MU-M04 Remote combat presentation
  'cf.social.chatPanel': false, // MU-M05 Chat panel (REQ-1)
  'cf.social.partyInvite': false, // MU-M06 Party invite
  'cf.ui.partyHud': false, // MU-M07 Party HUD
  'cf.net.presenceVisibility': false, // MU-M09 Visibility + presence
  'cf.net.loadBots': false, // MU-01 Load bots + capacity numbers
  'cf.net.antiCheat': false, // MU-02 Anti-cheat basics
  'cf.social.partyDungeon': false, // MU-M08 Party dungeon
  'cf.net.twoClientTest': false, // MU-M10 Two-client test, automated (REQ-4)
  'cf.net.overflowInstances': false, // MU-05 Overflow instances per cell
  'cf.net.gate6Checklist': false, // GATE-6 M6 gate (QA-6) headless half
  'cf.content.companionsContent': false, // CP-11 companions content S22
  'cf.content.raidRoster': false, // CP-12 raid roster content S23
  'cf.play.dungeonRoster': false, // AD-03 dungeon roster ~35
  'cf.play.raids': false, // AD-04 raids S23
  'cf.play.companions': false, // AD-05 companions S22
  'cf.perf.cloudStreamingSpike': false, // PF-08 cloud streaming spike
  'cf.ui.localization': false, // AU-02 localization framework
  'cf.ui.accessibilityAudit': false, // AU-03 accessibility + presentation pass
});

const FLAG_ENV = Object.freeze({
  'cf.anim.locomotionPolish': 'CONCORDIA_FF_ANIM_LOCOMOTION_POLISH',
  'cf.ui.settingsTabs': 'CONCORDIA_FF_UI_SETTINGS_TABS',
  'cf.mature': 'CONCORDIA_FF_MATURE',
  'cf.combat.serverAuthority': 'CONCORDIA_FF_COMBAT_SERVER_AUTHORITY',
  'cf.net.livingHub': 'CONCORDIA_FF_NET_LIVING_HUB',
  'cf.save.serverFirst': 'CONCORDIA_FF_SAVE_SERVER_FIRST',
  'cf.save.autosave': 'CONCORDIA_FF_SAVE_AUTOSAVE',
  'cf.save.playerState': 'FF_PLAYER_STATE',
  'cf.econ.vendors': 'CONCORDIA_FF_ECON_VENDORS',
  'cf.econ.stores': 'CONCORDIA_FF_ECON_STORES',
  'cf.mmo.hud': 'CONCORDIA_FF_MMO_HUD',
  'cf.mmo.resume': 'CONCORDIA_FF_MMO_RESUME',
  'cf.mmo.singleStream': 'CONCORDIA_FF_MMO_SINGLE_STREAM',
  'cf.quality.profiles': 'CONCORDIA_FF_QUALITY_PROFILES',
  'cf.world.cells': 'CONCORDIA_FF_WORLD_CELLS',
  'cf.world.addressables': 'CONCORDIA_FF_WORLD_ADDRESSABLES',
  'cf.anim.jumpFallLand': 'CONCORDIA_FF_ANIM_JUMP_FALL_LAND',
  'cf.anim.crouch': 'CONCORDIA_FF_ANIM_CROUCH',
  'cf.anim.swim': 'CONCORDIA_FF_ANIM_SWIM',
  'cf.anim.social': 'CONCORDIA_FF_ANIM_SOCIAL',
  'cf.anim.combat': 'CONCORDIA_FF_ANIM_COMBAT',
  'cf.perf.probe': 'CONCORDIA_FF_PERF_PROBE',
  'cf.combat.stamina': 'CONCORDIA_FF_COMBAT_STAMINA',
  'cf.combat.oneHitPerSwing': 'CONCORDIA_FF_COMBAT_ONE_HIT_PER_SWING',
  'cf.combat.unifiedTarget': 'CONCORDIA_FF_COMBAT_UNIFIED_TARGET',
  'cf.audio.footsteps': 'CONCORDIA_FF_AUDIO_FOOTSTEPS',
  'cf.anim.npcJobs': 'CONCORDIA_FF_ANIM_NPC_JOBS',
  'cf.anim.weaponSets': 'CONCORDIA_FF_ANIM_WEAPON_SETS',
  'cf.world.weather': 'CONCORDIA_FF_WORLD_WEATHER',
  'cf.world.dayNight': 'CONCORDIA_FF_WORLD_DAY_NIGHT',
  'cf.input.gamepadLook': 'CONCORDIA_FF_INPUT_GAMEPAD_LOOK',
  'cf.feel.shakeSettings': 'CONCORDIA_FF_FEEL_SHAKE_SETTINGS',
  'cf.social.reportBlockMute': 'CONCORDIA_FF_SOCIAL_REPORT_BLOCK_MUTE',
  'cf.mature.notice': 'CONCORDIA_FF_MATURE_NOTICE',
  'cf.combat.projectiles': 'CONCORDIA_FF_COMBAT_PROJECTILES',
  'cf.combat.attackTokens': 'CONCORDIA_FF_COMBAT_ATTACK_TOKENS',
  'cf.combat.archetypes': 'CONCORDIA_FF_COMBAT_ARCHETYPES',
  'cf.combat.eventConsumer': 'CONCORDIA_FF_COMBAT_EVENT_CONSUMER',
  'cf.combat.stableHostileIds': 'CONCORDIA_FF_COMBAT_STABLE_HOSTILE_IDS',
  'cf.combat.courtRefusal': 'CONCORDIA_FF_COMBAT_COURT_REFUSAL',
  'cf.hud.playerVitals': 'CONCORDIA_FF_HUD_PLAYER_VITALS',
  'cf.hud.damageNumbers': 'CONCORDIA_FF_HUD_DAMAGE_NUMBERS',
  'cf.hud.enemyHealthBars': 'CONCORDIA_FF_HUD_ENEMY_HEALTH_BARS',
  'cf.combat.aimAssist': 'CONCORDIA_FF_COMBAT_AIM_ASSIST',
  'cf.combat.lockOn': 'CONCORDIA_FF_COMBAT_LOCK_ON',
  'cf.feel.hitstop': 'CONCORDIA_FF_FEEL_HITSTOP',
  'cf.combat.poise': 'CONCORDIA_FF_COMBAT_POISE',
  'cf.combat.perilCounters': 'CONCORDIA_FF_COMBAT_PERIL_COUNTERS',
  'cf.combat.parry': 'CONCORDIA_FF_COMBAT_PARRY',
  'cf.combat.blockArc': 'CONCORDIA_FF_COMBAT_BLOCK_ARC',
  'cf.combat.weaponSwitch': 'CONCORDIA_FF_COMBAT_WEAPON_SWITCH',
  'cf.net.restRetry': 'CONCORDIA_FF_NET_REST_RETRY',
  'cf.net.systemClient': 'CONCORDIA_FF_NET_SYSTEM_CLIENT',
  'cf.gear.inventoryModel': 'CONCORDIA_FF_GEAR_INVENTORY_MODEL',
  'cf.gear.equipmentSlots': 'CONCORDIA_FF_GEAR_EQUIPMENT_SLOTS',
  'cf.gear.tooltips': 'CONCORDIA_FF_GEAR_TOOLTIPS',
  'cf.gear.inventorySync': 'CONCORDIA_FF_GEAR_INVENTORY_SYNC',
  'cf.gear.containers': 'CONCORDIA_FF_GEAR_CONTAINERS',
  'cf.gear.forgePanel': 'CONCORDIA_FF_GEAR_FORGE_PANEL',
  'cf.gear.craftPath': 'CONCORDIA_FF_GEAR_CRAFT_PATH',
  'cf.gear.gatheringNodes': 'CONCORDIA_FF_GEAR_GATHERING_NODES',
  'cf.gear.cooking': 'CONCORDIA_FF_GEAR_COOKING',
  'cf.quest.journal': 'CONCORDIA_FF_QUEST_JOURNAL',
  'cf.quest.tracker': 'CONCORDIA_FF_QUEST_TRACKER',
  'cf.quest.giverMarkers': 'CONCORDIA_FF_QUEST_GIVER_MARKERS',
  'cf.quest.sync': 'CONCORDIA_FF_QUEST_SYNC',
  'cf.quest.authority': 'CONCORDIA_FF_QUEST_AUTHORITY',
  'cf.quest.defeat': 'CONCORDIA_FF_QUEST_DEFEAT',
  'cf.quest.dialogue': 'CONCORDIA_FF_QUEST_DIALOGUE',
  'cf.loot.identity': 'CONCORDIA_FF_LOOT_IDENTITY',
  'cf.loot.drops': 'CONCORDIA_FF_LOOT_DROPS',
  'cf.loot.pickup': 'CONCORDIA_FF_LOOT_PICKUP',
  'cf.creative.conkayBridge': 'CONCORDIA_FF_CREATIVE_CONKAY_BRIDGE',
  'cf.combat.firearms': 'CONCORDIA_FF_COMBAT_FIREARMS',
  'cf.combat.spellcasting': 'CONCORDIA_FF_COMBAT_SPELLCASTING',
  'cf.creative.gunsmithingBench': 'CONCORDIA_FF_CREATIVE_GUNSMITHING_BENCH',
  'cf.creative.spellcraftingDesk': 'CONCORDIA_FF_CREATIVE_SPELLCRAFTING_DESK',
  'cf.mature.ragdolls': 'CONCORDIA_FF_MATURE_RAGDOLLS',
  'cf.mature.corpses': 'CONCORDIA_FF_MATURE_CORPSES',
  'cf.mature.deathRespawn': 'CONCORDIA_FF_MATURE_DEATH_RESPAWN',
  'cf.combat.skillSheetCounts': 'CONCORDIA_FF_COMBAT_SKILL_SHEET_COUNTS',
  'cf.anim.validationPass': 'CONCORDIA_FF_ANIM_VALIDATION_PASS',
  'cf.mature.courtHubGoreGuard': 'CONCORDIA_FF_MATURE_COURT_HUB_GORE_GUARD',
  'cf.core.contentPacks': 'CONCORDIA_FF_CORE_CONTENT_PACKS',
  'cf.combat.unifiedDefense': 'CONCORDIA_FF_COMBAT_UNIFIED_DEFENSE',
  'cf.core.tunyaSliceVerify': 'CONCORDIA_FF_CORE_TUNYA_SLICE_VERIFY',
  'cf.audio.combatMixer': 'CONCORDIA_FF_AUDIO_COMBAT_MIXER',
  'cf.combat.weaponTrails': 'CONCORDIA_FF_COMBAT_WEAPON_TRAILS',
  'cf.quest.observeObjective': 'CONCORDIA_FF_QUEST_OBSERVE_OBJECTIVE',
  'cf.quest.relicAnyOfTravel': 'CONCORDIA_FF_QUEST_RELIC_ANY_OF_TRAVEL',
  'cf.play.progressionSlot': 'CONCORDIA_FF_PLAY_PROGRESSION_SLOT',
  'cf.ui.colorblindPalettes': 'CONCORDIA_FF_UI_COLORBLIND_PALETTES',
  'cf.hub.organicPlacement': 'CONCORDIA_FF_HUB_ORGANIC_PLACEMENT',
  'cf.hub.hubkitFamilies': 'CONCORDIA_FF_HUB_HUBKIT_FAMILIES',
  'cf.hub.metro': 'CONCORDIA_FF_HUB_METRO',
  'cf.hub.crownRoads': 'CONCORDIA_FF_HUB_CROWN_ROADS',
  'cf.hub.gateTransition': 'CONCORDIA_FF_HUB_GATE_TRANSITION',
  'cf.hub.travelBook': 'CONCORDIA_FF_HUB_TRAVEL_BOOK',
  'cf.hub.marketPlaza': 'CONCORDIA_FF_HUB_MARKET_PLAZA',
  'cf.hub.academyObservatory': 'CONCORDIA_FF_HUB_ACADEMY_OBSERVATORY',
  'cf.hub.industrialDistricts': 'CONCORDIA_FF_HUB_INDUSTRIAL_DISTRICTS',
  'cf.hub.zones': 'CONCORDIA_FF_HUB_ZONES',
  'cf.hub.towns': 'CONCORDIA_FF_HUB_TOWNS',
  'cf.hub.worldMap': 'CONCORDIA_FF_HUB_WORLD_MAP',
  'cf.assets.familyResolver': 'CONCORDIA_FF_ASSETS_FAMILY_RESOLVER',
  'cf.anim.npcBodies': 'CONCORDIA_FF_ANIM_NPC_BODIES',
  'cf.anim.emotes': 'CONCORDIA_FF_ANIM_EMOTES',
  'cf.perf.heapDownloadBudget': 'CONCORDIA_FF_PERF_HEAP_DOWNLOAD_BUDGET',
  'cf.perf.webgpuSpike': 'CONCORDIA_FF_PERF_WEBGPU_SPIKE',
  'cf.perf.threadsSpike': 'CONCORDIA_FF_PERF_THREADS_SPIKE',
  'cf.perf.rendererReduction': 'CONCORDIA_FF_PERF_RENDERER_REDUCTION',
  'cf.perf.skinnedLod': 'CONCORDIA_FF_PERF_SKINNED_LOD',
  'cf.mature.woundStates': 'CONCORDIA_FF_MATURE_WOUND_STATES',
  'cf.economy.worldMarketSparks': 'CONCORDIA_FF_ECONOMY_WORLD_MARKET_SPARKS',
  'cf.economy.servicesSparks': 'CONCORDIA_FF_ECONOMY_SERVICES_SPARKS',
  'cf.economy.worldMarketScreen': 'CONCORDIA_FF_ECONOMY_WORLD_MARKET_SCREEN',
  'cf.economy.dualWalletHud': 'CONCORDIA_FF_ECONOMY_DUAL_WALLET_HUD',
  'cf.economy.dtuWorldObjects': 'CONCORDIA_FF_ECONOMY_DTU_WORLD_OBJECTS',
  'cf.economy.evoAssetProvenance': 'CONCORDIA_FF_ECONOMY_EVO_ASSET_PROVENANCE',
  'cf.economy.spellbookDtu': 'CONCORDIA_FF_ECONOMY_SPELLBOOK_DTU',
  'cf.economy.housing': 'CONCORDIA_FF_ECONOMY_HOUSING',
  'cf.economy.lensDistricts': 'CONCORDIA_FF_ECONOMY_LENS_DISTRICTS',
  'cf.hud.caravanTrade': 'CONCORDIA_FF_HUD_CARAVAN_TRADE',
  'cf.standing.panel': 'CONCORDIA_FF_STANDING_PANEL',
  'cf.standing.effects': 'CONCORDIA_FF_STANDING_EFFECTS',
  'cf.play.skillSheet': 'CONCORDIA_FF_PLAY_SKILL_SHEET',
  'cf.play.progressionPresentation': 'CONCORDIA_FF_PLAY_PROGRESSION_PRESENTATION',
  'cf.audio.uiSounds': 'CONCORDIA_FF_AUDIO_UI_SOUNDS',
  'cf.audio.subtitles': 'CONCORDIA_FF_AUDIO_SUBTITLES',
  'cf.audio.reducedMotionAudit': 'CONCORDIA_FF_AUDIO_REDUCED_MOTION_AUDIT',
  'cf.quest.stealthTraverse': 'CONCORDIA_FF_QUEST_STEALTH_TRAVERSE',
  'cf.quest.timeWindow': 'CONCORDIA_FF_QUEST_TIME_WINDOW',
  'cf.quest.branchClue': 'CONCORDIA_FF_QUEST_BRANCH_CLUE',
  'cf.quest.craftObjectives': 'CONCORDIA_FF_QUEST_CRAFT_OBJECTIVES',
  'cf.quest.attendEvent': 'CONCORDIA_FF_QUEST_ATTEND_EVENT',
  'cf.quest.hubStories': 'CONCORDIA_FF_QUEST_HUB_STORIES',
  'cf.quest.dialogueTrees': 'CONCORDIA_FF_QUEST_DIALOGUE_TREES',
  'cf.world.npcSchedules': 'CONCORDIA_FF_WORLD_NPC_SCHEDULES',
  'cf.world.ambientDensity': 'CONCORDIA_FF_WORLD_AMBIENT_DENSITY',
  'cf.world.livingLoop': 'CONCORDIA_FF_WORLD_LIVING_LOOP',
  'cf.content.heroArchetypes': 'CONCORDIA_FF_CONTENT_HERO_ARCHETYPES',
  'cf.play.characterCreator': 'CONCORDIA_FF_PLAY_CHARACTER_CREATOR',
  'cf.anim.creatureRigAudit': 'CONCORDIA_FF_ANIM_CREATURE_RIG_AUDIT',
  'cf.anim.creatureLocomotion': 'CONCORDIA_FF_ANIM_CREATURE_LOCOMOTION',
  'cf.mature.creatureGore': 'CONCORDIA_FF_MATURE_CREATURE_GORE',
  'cf.content.meshyPlacement': 'CONCORDIA_FF_CONTENT_MESHY_PLACEMENT',
  'cf.content.creaturesCompile': 'CONCORDIA_FF_CONTENT_CREATURES_COMPILE',
  'cf.play.bestiaryRuinsHub': 'CONCORDIA_FF_PLAY_BESTIARY_RUINS_HUB',
  'cf.play.bestiarySunderingTunya': 'CONCORDIA_FF_PLAY_BESTIARY_SUNDERING_TUNYA',
  'cf.content.interiorGrammar': 'CONCORDIA_FF_CONTENT_INTERIOR_GRAMMAR',
  'cf.content.ruinsSettlements': 'CONCORDIA_FF_CONTENT_RUINS_SETTLEMENTS',
  'cf.content.sunderingSettlements': 'CONCORDIA_FF_CONTENT_SUNDERING_SETTLEMENTS',
  'cf.content.roomProps': 'CONCORDIA_FF_CONTENT_ROOM_PROPS',
  'cf.content.capitalInteriors': 'CONCORDIA_FF_CONTENT_CAPITAL_INTERIORS',
  'cf.world.hlodImpostor': 'CONCORDIA_FF_WORLD_HLOD_IMPOSTOR',
  'cf.world.scatterInstancing': 'CONCORDIA_FF_WORLD_SCATTER_INSTANCING',
  'cf.world.navTiles': 'CONCORDIA_FF_WORLD_NAV_TILES',
  'cf.world.waterCoasts': 'CONCORDIA_FF_WORLD_WATER_COASTS',
  'cf.world.streetGrid': 'CONCORDIA_FF_WORLD_STREET_GRID',
  'cf.world.regionalRoads': 'CONCORDIA_FF_WORLD_REGIONAL_ROADS',
  'cf.content.grokQuestImport': 'CONCORDIA_FF_CONTENT_GROK_QUEST_IMPORT',
  'cf.content.activityDensity': 'CONCORDIA_FF_CONTENT_ACTIVITY_DENSITY',
  'cf.content.wildernessPois': 'CONCORDIA_FF_CONTENT_WILDERNESS_POIS',
  'cf.hud.bossPresenter': 'CONCORDIA_FF_HUD_BOSS_PRESENTER',
  'cf.combat.hollowWarden': 'CONCORDIA_FF_COMBAT_HOLLOW_WARDEN',
  'cf.play.dungeonHold': 'CONCORDIA_FF_PLAY_DUNGEON_HOLD',
  'cf.play.hordeExtraction': 'CONCORDIA_FF_PLAY_HORDE_EXTRACTION',
  'cf.world.packHorse': 'CONCORDIA_FF_WORLD_PACK_HORSE',
  'cf.world.hitchedWagon': 'CONCORDIA_FF_WORLD_HITCHED_WAGON',
  'cf.creative.throwables': 'CONCORDIA_FF_CREATIVE_THROWABLES',
  'cf.content.tunyaSettlements': 'CONCORDIA_FF_CONTENT_TUNYA_SETTLEMENTS',
  'cf.content.crimeSettlements': 'CONCORDIA_FF_CONTENT_CRIME_SETTLEMENTS',
  'cf.content.gridSettlements': 'CONCORDIA_FF_CONTENT_GRID_SETTLEMENTS',
  'cf.play.bestiaryCrimeGrid': 'CONCORDIA_FF_PLAY_BESTIARY_CRIME_GRID',
  'cf.play.bestiaryDawnFrontier': 'CONCORDIA_FF_PLAY_BESTIARY_DAWN_FRONTIER',
  'cf.assets.primReplacement': 'CONCORDIA_FF_ASSETS_PRIM_REPLACEMENT',
  'cf.content.frontierSettlements': 'CONCORDIA_FF_CONTENT_FRONTIER_SETTLEMENTS',
  'cf.content.dawnSettlements': 'CONCORDIA_FF_CONTENT_DAWN_SETTLEMENTS',
  'cf.content.crucibleSettlements': 'CONCORDIA_FF_CONTENT_CRUCIBLE_SETTLEMENTS',
  'cf.content.sereSettlements': 'CONCORDIA_FF_CONTENT_SERE_SETTLEMENTS',
  'cf.content.capitalInteriorsPart2': 'CONCORDIA_FF_CONTENT_CAPITAL_INTERIORS_PART2',
  'cf.content.wildernessPoisB': 'CONCORDIA_FF_CONTENT_WILDERNESS_POIS_B',
  'cf.world.regionalRoadsB': 'CONCORDIA_FF_WORLD_REGIONAL_ROADS_B',
  'cf.play.bestiaryCrucibleSere': 'CONCORDIA_FF_PLAY_BESTIARY_CRUCIBLE_SERE',
  'cf.combat.tideColossus': 'CONCORDIA_FF_COMBAT_TIDE_COLOSSUS',
  'cf.play.worldBossSpawns': 'CONCORDIA_FF_PLAY_WORLD_BOSS_SPAWNS',
  'cf.quest.mainArc': 'CONCORDIA_FF_QUEST_MAIN_ARC',
  'cf.play.crimeHeat': 'CONCORDIA_FF_PLAY_CRIME_HEAT',
  'cf.play.factionWarsVisible': 'CONCORDIA_FF_PLAY_FACTION_WARS_VISIBLE',
  'cf.quest.frontierRuinsChains': 'CONCORDIA_FF_QUEST_FRONTIER_RUINS_CHAINS',
  'cf.quest.crimeGridChains': 'CONCORDIA_FF_QUEST_CRIME_GRID_CHAINS',
  'cf.quest.sunderingDawnChains': 'CONCORDIA_FF_QUEST_SUNDERING_DAWN_CHAINS',
  'cf.quest.crucibleTunyaSereChains': 'CONCORDIA_FF_QUEST_CRUCIBLE_TUNYA_SERE_CHAINS',
  'cf.city.guildHalls': 'CONCORDIA_FF_CITY_GUILD_HALLS',
  'cf.city.streamScreens': 'CONCORDIA_FF_CITY_STREAM_SCREENS',
  'cf.city.minigames': 'CONCORDIA_FF_CITY_MINIGAMES',
  'cf.economy.concordExchange': 'CONCORDIA_FF_ECONOMY_CONCORD_EXCHANGE',
  'cf.economy.blackMarketCrime': 'CONCORDIA_FF_ECONOMY_BLACK_MARKET_CRIME',
  'cf.mature.ratingSelfAssessment': 'CONCORDIA_FF_MATURE_RATING_SELF_ASSESSMENT',
  'cf.audio.ambientPerLand': 'CONCORDIA_FF_AUDIO_AMBIENT_PER_LAND',
  'cf.audio.musicSourcing': 'CONCORDIA_FF_AUDIO_MUSIC_SOURCING',
  'cf.world.legacyRingRetirement': 'CONCORDIA_FF_WORLD_LEGACY_RING_RETIREMENT',
  'cf.vehicle.meshPipeline': 'CONCORDIA_FF_VEHICLE_MESH_PIPELINE',
  'cf.vehicle.groundVehicles': 'CONCORDIA_FF_VEHICLE_GROUND_VEHICLES',
  'cf.vehicle.mountsPerLand': 'CONCORDIA_FF_VEHICLE_MOUNTS_PER_LAND',
  'cf.world.jobsOccupations': 'CONCORDIA_FF_WORLD_JOBS_OCCUPATIONS',
  'cf.world.worldLawMechanics': 'CONCORDIA_FF_WORLD_WORLD_LAW_MECHANICS',
  'cf.net.aoiInterest': 'CONCORDIA_FF_NET_AOI_INTEREST',
  'cf.net.movementAuthority': 'CONCORDIA_FF_NET_MOVEMENT_AUTHORITY',
  'cf.net.remotePlayers': 'CONCORDIA_FF_NET_REMOTE_PLAYERS',
  'cf.ui.nameplates': 'CONCORDIA_FF_UI_NAMEPLATES',
  'cf.combat.remotePresentation': 'CONCORDIA_FF_COMBAT_REMOTE_PRESENTATION',
  'cf.social.chatPanel': 'CONCORDIA_FF_SOCIAL_CHAT_PANEL',
  'cf.social.partyInvite': 'CONCORDIA_FF_SOCIAL_PARTY_INVITE',
  'cf.ui.partyHud': 'CONCORDIA_FF_UI_PARTY_HUD',
  'cf.net.presenceVisibility': 'CONCORDIA_FF_NET_PRESENCE_VISIBILITY',
  'cf.net.loadBots': 'CONCORDIA_FF_NET_LOAD_BOTS',
  'cf.net.antiCheat': 'CONCORDIA_FF_NET_ANTI_CHEAT',
  'cf.social.partyDungeon': 'CONCORDIA_FF_SOCIAL_PARTY_DUNGEON',
  'cf.net.twoClientTest': 'CONCORDIA_FF_NET_TWO_CLIENT_TEST',
  'cf.net.overflowInstances': 'CONCORDIA_FF_NET_OVERFLOW_INSTANCES',
  'cf.net.gate6Checklist': 'CONCORDIA_FF_NET_GATE6_CHECKLIST',
  'cf.content.companionsContent': 'CONCORDIA_FF_CONTENT_COMPANIONS_CONTENT',
  'cf.content.raidRoster': 'CONCORDIA_FF_CONTENT_RAID_ROSTER',
  'cf.play.dungeonRoster': 'CONCORDIA_FF_PLAY_DUNGEON_ROSTER',
  'cf.play.raids': 'CONCORDIA_FF_PLAY_RAIDS',
  'cf.play.companions': 'CONCORDIA_FF_PLAY_COMPANIONS',
  'cf.perf.cloudStreamingSpike': 'CONCORDIA_FF_PERF_CLOUD_STREAMING_SPIKE',
  'cf.ui.localization': 'CONCORDIA_FF_UI_LOCALIZATION',
  'cf.ui.accessibilityAudit': 'CONCORDIA_FF_UI_ACCESSIBILITY_AUDIT',
});

/**
 * A fresh copy of the advertised flag set, for the gateway's hello. A copy
 * (not the frozen object) so a caller can never mutate the advertisement.
 * @returns {Object<string, boolean>}
 */
export function getConcordiaHelloFlags(env = process.env) {
  const flags = { ...CONCORDIA_HELLO_FLAGS };
  for (const [flag, envName] of Object.entries(FLAG_ENV)) {
    const raw = env?.[envName];
    if (raw == null) continue;
    const v = String(raw).trim().toLowerCase();
    if (v === '1' || v === 'true' || v === 'on') flags[flag] = true;
    else if (v === '0' || v === 'false' || v === 'off') flags[flag] = false;
    // Invalid values are ignored: the shipped default stands.
  }
  return flags;
}

/**
 * Mount a Unity-compatible client endpoint at /unity-ws.
 * Same protocol as /godot-ws, with Unity-specific message types.
 * @param {import('http').Server} server
 * @param {object} deps
 * @returns {object}
 */
export function mountUnityGateway(server, deps) {
  // Reuses godot-gateway's mounting logic (same WebSocket, same auth, same rooms)
  // Unity-specific messages are routed through onClientMessage
  const verifyToken = async (token, meta = {}) => {
    if (token && token !== "unity-local-guest" && typeof deps.verifyToken === "function") {
      const hit = await deps.verifyToken(token);
      if (hit) return hit;
    }
    // The web build sends no bearer: the page's login is the httpOnly
    // concord_auth cookie, which the browser sends on the socket upgrade.
    if (meta.cookieToken && typeof deps.verifyToken === "function") {
      const hit = await deps.verifyToken(meta.cookieToken);
      if (hit) return hit;
    }
    // Kitchen / Editor guest. Remote production still requires a real bearer.
    // Loopback (this box's Unity Editor → :5050) may use unity-local-guest
    // so Concord 2B can answer without a Convai cloud key. Behind nginx every
    // visitor's socket is 127.0.0.1 too, so a forwarded connection never counts.
    const loopback = isLoopback(meta.remoteAddress) && meta.forwarded !== true;
    if (!token || token === "unity-local-guest") {
      if (process.env.NODE_ENV !== "production" || (token === "unity-local-guest" && loopback)) {
        return { userId: "unity-local-guest" };
      }
    }
    return null;
  };
  const getUser = async (userId) => {
    if (userId === "unity-local-guest") {
      return { id: "unity-local-guest", username: "unity-local" };
    }
    if (typeof deps.getUser === "function") return deps.getUser(userId);
    return null;
  };
  return mountGodotGateway(server, {
    ...deps,
    verifyToken,
    getUser,
    path: '/unity-ws',
    clientHint: 'unity',
    getHelloFlags: getConcordiaHelloFlags,
    // MA-01: hello advertises matureEligible from the account data
    // shape only (deps.getAccountShape(userId) sync provider; absent
    // provider or absent data = false, never inferred). cf.mature
    // itself stays default OFF in the flag set above.
    getHelloExtras: (payload) => ({
      matureEligible: matureEligible(
        typeof deps.getAccountShape === "function"
          ? deps.getAccountShape(payload?.userId) : null),
    }),
  });
}

/**
 * Build a Unity-compatible scene descriptor from the existing exportScene.
 * Unity reads the same JSON, with Unity-specific extras for materials, lighting,
 * and shader hints (Unity uses Shader Graph / Standard Shader).
 *
 * @param {object} sceneDescriptor  output from exportScene(db, worldId)
 * @returns {object} unitySceneDescriptor
 */
export function toUnityScene(sceneDescriptor) {
  if (!sceneDescriptor || !sceneDescriptor.ok) return sceneDescriptor;
  return {
    ...sceneDescriptor,
    format: 'concord-unity-scene/v1',
    engineHints: {
      unityVersion: '2022.3+',
      renderPipeline: 'universal',
      shaderModel: 'standard',
      // Unity reads the same .gltf/.glb files Three.js + Godot use
      assetFormat: 'glb',
      // Unity's "Standard Assets" First Person Controller hooks into player:move
      controllers: {
        first_person: true,
        third_person: true,
        // Camera follows player per character_controller.gd pattern
        follow_camera: true,
      },
    },
    // Unity-specific: pre-warmed asset bundles for the world
    assetBundles: sceneDescriptor.nodes?.map(n => ({
      nodeId: n.id,
      assetUrl: n.url || `/models/${n.kind}/${n.id}.glb`,
      // Unity's "asset" is a GameObject with mesh + materials + colliders
      gameObjectHint: {
        needsMeshRenderer: true,
        needsCollider: n.collidable !== false,
        needsRigidbody: n.kinematic === false,
      },
    })) || [],
  };
}

/**
 * Build a Unity asset list for the asset-bundle downloader.
 * Unity prefabs ship as .prefab (YAML), but Unity can also import .glb directly
 * via GLTFImporter (com.unity.formats.glb). We use .glb for cross-client compatibility.
 *
 * @param {string} worldId
 * @returns {Array<{kind:string, id:string, glbUrl:string, thumbnailUrl:string|null}>}
 */
export function getUnityAssetList(worldId) {
  const registry = {
    'concordia-hub': [
      { kind: 'building', id: 'forge', glbUrl: '/models/building/forge.glb' },
      { kind: 'building', id: 'tower', glbUrl: '/models/building/tower.glb' },
      { kind: 'building', id: 'market', glbUrl: '/models/building/market.glb' },
      { kind: 'building', id: 'tavern', glbUrl: '/models/building/tavern.glb' },
      { kind: 'building', id: 'archive', glbUrl: '/models/building/archive.glb' },
      { kind: 'building', id: 'kenney-city-garage', glbUrl: '/models/building/kenney_city/models/building-garage.glb' },
      { kind: 'building', id: 'kenney-city-small-a', glbUrl: '/models/building/kenney_city/models/building-small-a.glb' },
      { kind: 'building', id: 'kenney-city-small-b', glbUrl: '/models/building/kenney_city/models/building-small-b.glb' },
      { kind: 'building', id: 'kenney-city-small-c', glbUrl: '/models/building/kenney_city/models/building-small-c.glb' },
      { kind: 'building', id: 'kenney-city-small-d', glbUrl: '/models/building/kenney_city/models/building-small-d.glb' },
      { kind: 'terrain', id: 'road-straight', glbUrl: '/models/building/kenney_city/models/road-straight.glb' },
      { kind: 'terrain', id: 'road-intersection', glbUrl: '/models/building/kenney_city/models/road-intersection.glb' },
      { kind: 'terrain', id: 'pavement', glbUrl: '/models/building/kenney_city/models/pavement.glb' },
      { kind: 'terrain', id: 'grass', glbUrl: '/models/building/kenney_city/models/grass.glb' },
      { kind: 'vegetation', id: 'kenney-trees', glbUrl: '/models/building/kenney_city/models/grass-trees.glb' },
    ],
    cyber: [
      { kind: 'creature', id: 'quadruped_01', glbUrl: '/models/creature/quadruped_01.glb' },
      { kind: 'building', id: 'server-rack', glbUrl: '/models/prop/server-rack.glb' },
    ],
    fantasy: [
      { kind: 'building', id: 'forge', glbUrl: '/models/building/forge.glb' },
      { kind: 'building', id: 'tavern', glbUrl: '/models/building/tavern.glb' },
    ],
    crime: [
      { kind: 'building', id: 'kenney-city-garage', glbUrl: '/models/building/kenney_city/models/building-garage.glb' },
    ],
    superhero: [
      { kind: 'building', id: 'kenney-city-small-c', glbUrl: '/models/building/kenney_city/models/building-small-c.glb' },
    ],
    'concord-link-frontier': [
      { kind: 'building', id: 'tower', glbUrl: '/models/building/tower.glb' },
    ],
    'lattice-crucible': [
      { kind: 'terrain', id: 'road-straight', glbUrl: '/models/building/kenney_city/models/road-straight.glb' },
    ],
    'sovereign-ruins': [
      { kind: 'building', id: 'tower', glbUrl: '/models/building/tower.glb' },
      { kind: 'vegetation', id: 'kenney-trees-tall', glbUrl: '/models/building/kenney_city/models/grass-trees-tall.glb' },
    ],
    tunya: [
      { kind: 'terrain', id: 'grass', glbUrl: '/models/building/kenney_city/models/grass.glb' },
      { kind: 'vegetation', id: 'kenney-trees-tall', glbUrl: '/models/building/kenney_city/models/grass-trees-tall.glb' },
    ],
  };
  return registry[worldId] || [];
}

/**
 * Generate Unity WebGL build settings (for inclusion in project.godot-equivalent
 * Unity scene file). Returns the BuildSettings JSON that a Unity build script
 * would consume.
 *
 * @param {string} sceneName
 * @param {Array} sceneAssets
 * @returns {object}
 */
export function unityBuildSettings(sceneName, sceneAssets) {
  return {
    scenes: [
      {
        path: `Assets/Scenes/${sceneName}.unity`,
        enabled: true,
      },
    ],
    bundleAssets: sceneAssets.map(a => ({
      assetPath: a.glbUrl.replace('/models/', 'Assets/Models/'),
      bundleName: `${a.kind}-${a.id}`,
    })),
    webgl: {
      compressionFormat: 'brotli',
      developmentBuild: false,
      memorySize: 512,
      threading: 'disabled', // Sandboxed environment
    },
  };
}

export default {
  mountUnityGateway,
  getConcordiaHelloFlags,
  CONCORDIA_HELLO_FLAGS,
  toUnityScene,
  getUnityAssetList,
  unityBuildSettings,
  UNITY_MESSAGE_TYPES,
};
