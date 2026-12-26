using System;
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// The ConcordiaFlags registry (MST-W3-11 P0-20): the one place client
    /// feature flags (cf.*) are read. Every slice's new behaviour sits behind
    /// a flag and reads it through <see cref="On"/> (CONCORDIA_PLAN: client
    /// flags are cf.*, read through ConcordiaFlags.On()).
    ///
    /// Resolution order for a flag:
    ///   1. the server-advertised value — the Unity hello's flags object
    ///      (server/lib/unity-bridge.js advertises the set; ConcordClient
    ///      applies it on hello) — when the server advertised the flag;
    ///   2. the local value: a local override set with <see cref="SetLocal"/>,
    ///      else the shipped default below;
    ///   3. OFF — a flag nobody knows is off.
    /// That is the slice's acceptance in one rule: unknown = off;
    /// server-advertised flag overrides local.
    /// </summary>
    public static class ConcordiaFlags
    {
        /// <summary>cf.anim.locomotionPolish — the P0-13 locomotion polish.</summary>
        public const string LocomotionPolish = "cf.anim.locomotionPolish";

        /// <summary>cf.ui.settingsTabs — the P0-11 settings tabs.</summary>
        public const string SettingsTabs = "cf.ui.settingsTabs";

        /// <summary>cf.mature — the MA-01 mature-content gate.</summary>
        public const string Mature = "cf.mature";

        /// <summary>cf.combat.serverAuthority — P0-14 combat client halves.</summary>
        public const string CombatServerAuthority = "cf.combat.serverAuthority";

        /// <summary>cf.net.livingHub — P0-15 net + living hub. Default ON:
        /// the slice landed live and ungated; the flag is its kill-switch
        /// (server advertisement or local override turns it off).</summary>
        public const string NetLivingHub = "cf.net.livingHub";

        /// <summary>cf.save.serverFirst — P0-21…P0-24 server-first save chain.
        /// Default OFF: flag off = legacy local save behaviour unchanged.</summary>
        public const string SaveServerFirst = "cf.save.serverFirst";

        /// <summary>cf.save.autosave — P0-25 autosave + indicator. Default OFF.</summary>
        public const string SaveAutosave = "cf.save.autosave";

        /// <summary>cf.save.playerState — P0-23 last safe world/position
        /// (server FF_PLAYER_STATE). Default OFF.</summary>
        public const string SavePlayerState = "cf.save.playerState";

        /// <summary>cf.econ.vendors — CI-03 hub NPC vendor panel. Default OFF.</summary>
        public const string EconVendors = "cf.econ.vendors";

        /// <summary>cf.econ.stores — CI-04 creator storefronts. Default OFF;
        /// purchases are record-only while money is off.</summary>
        public const string EconStores = "cf.econ.stores";

        /// <summary>cf.mmo.hud — MU-M01 connection status HUD. Default OFF.</summary>
        public const string MmoHud = "cf.mmo.hud";

        /// <summary>cf.mmo.resume — MU-06 reconnect + session resume. Default OFF.</summary>
        public const string MmoResume = "cf.mmo.resume";

        /// <summary>cf.mmo.singleStream — MU-04 single position stream. Default OFF.</summary>
        public const string MmoSingleStream = "cf.mmo.singleStream";

        /// <summary>cf.quality.profiles — PF-02 quality profiles. Default OFF.</summary>
        public const string QualityProfiles = "cf.quality.profiles";

        /// <summary>cf.world.cells — WF-03 terrain tiles / world cells. Default OFF.</summary>
        public const string WorldCells = "cf.world.cells";

        /// <summary>cf.world.addressables — WF-04 addressables remote catalogs. Default OFF.</summary>
        public const string WorldAddressables = "cf.world.addressables";

        /// <summary>cf.anim.jumpFallLand — AN-F05 jump/fall/land. Default OFF.</summary>
        public const string AnimJumpFallLand = "cf.anim.jumpFallLand";

        /// <summary>cf.anim.crouch — AN-F06 crouch. Default OFF.</summary>
        public const string AnimCrouch = "cf.anim.crouch";

        /// <summary>cf.anim.swim — AN-F07 swim. Default OFF.</summary>
        public const string AnimSwim = "cf.anim.swim";

        /// <summary>cf.anim.social — AN-F17 interact clips. Default OFF.</summary>
        public const string AnimSocial = "cf.anim.social";

        /// <summary>cf.anim.combat — AN-F09 action clip sync. Default OFF.</summary>
        public const string AnimCombat = "cf.anim.combat";

        /// <summary>cf.perf.probe — PF-01 perf probe. Default OFF.</summary>
        public const string PerfProbe = "cf.perf.probe";

        /// <summary>cf.feel.shakeSettings — AN-F22 shake respects settings. Default OFF.</summary>
        public const string FeelShakeSettings = "cf.feel.shakeSettings";

        /// <summary>cf.input.gamepadLook — AN-F23 gamepad look curves. Default OFF.</summary>
        public const string InputGamepadLook = "cf.input.gamepadLook";

        /// <summary>cf.world.dayNight — AR-W28 day/night. Default OFF.</summary>
        public const string WorldDayNight = "cf.world.dayNight";

        /// <summary>cf.world.weather — AR-W29 weather. Default OFF.</summary>
        public const string WorldWeather = "cf.world.weather";

        /// <summary>cf.anim.weaponSets — AN-08 magic/firearm clip sets. Default OFF.</summary>
        public const string AnimWeaponSets = "cf.anim.weaponSets";

        /// <summary>cf.anim.npcJobs — AN-F19 NPC job animations. Default OFF.</summary>
        public const string AnimNpcJobs = "cf.anim.npcJobs";

        /// <summary>cf.audio.footsteps — AU-P03 footsteps by surface. Default OFF.</summary>
        public const string AudioFootsteps = "cf.audio.footsteps";

        /// <summary>cf.combat.unifiedTarget — SY-C01 unified combat target. Default OFF.</summary>
        public const string CombatUnifiedTarget = "cf.combat.unifiedTarget";

        /// <summary>cf.combat.oneHitPerSwing — SY-C02 one hit per target per swing. Default OFF.</summary>
        public const string CombatOneHitPerSwing = "cf.combat.oneHitPerSwing";

        /// <summary>cf.combat.stamina — SY-C06 stamina model. Default OFF.</summary>
        public const string CombatStamina = "cf.combat.stamina";

        /// <summary>cf.combat.weaponSwitch — SY-C05 weapon switching. Default OFF.</summary>
        public const string CombatWeaponSwitch = "cf.combat.weaponSwitch";

        /// <summary>cf.combat.blockArc — SY-C07 block frontal arc. Default OFF.</summary>
        public const string CombatBlockArc = "cf.combat.blockArc";

        /// <summary>cf.combat.parry — SY-C08 parry to riposte. Default OFF.</summary>
        public const string CombatParry = "cf.combat.parry";

        /// <summary>cf.combat.perilCounters — SY-C09 peril counters + perfect dodge. Default OFF.</summary>
        public const string CombatPerilCounters = "cf.combat.perilCounters";

        /// <summary>cf.combat.poise — SY-C10 enemy poise + stagger. Default OFF.</summary>
        public const string CombatPoise = "cf.combat.poise";

        /// <summary>cf.feel.hitstop — SY-C11 hitstop + impact. Default OFF.</summary>
        public const string FeelHitstop = "cf.feel.hitstop";

        /// <summary>cf.combat.lockOn — SY-C12 lock-on. Default OFF.</summary>
        public const string CombatLockOn = "cf.combat.lockOn";

        /// <summary>cf.combat.aimAssist — SY-C13 soft aim assist. Default OFF.</summary>
        public const string CombatAimAssist = "cf.combat.aimAssist";

        /// <summary>cf.hud.enemyHealthBars — SY-C14 enemy health bars. Default OFF.</summary>
        public const string HudEnemyHealthBars = "cf.hud.enemyHealthBars";

        /// <summary>cf.hud.damageNumbers — SY-C15 damage numbers. Default OFF.</summary>
        public const string HudDamageNumbers = "cf.hud.damageNumbers";

        /// <summary>cf.hud.playerVitals — SY-C16 player vitals. Default OFF.</summary>
        public const string HudPlayerVitals = "cf.hud.playerVitals";

        /// <summary>cf.combat.courtRefusal — SY-C18 Court refusal regression. Default OFF.</summary>
        public const string CombatCourtRefusal = "cf.combat.courtRefusal";

        /// <summary>cf.combat.stableHostileIds — SY-C20 stable hostile ids. Default OFF.</summary>
        public const string CombatStableHostileIds = "cf.combat.stableHostileIds";

        /// <summary>cf.combat.eventConsumer — SY-C21 combat event consumer. Default OFF.</summary>
        public const string CombatEventConsumer = "cf.combat.eventConsumer";

        /// <summary>cf.combat.archetypes — SY-C22 enemy archetype framework. Default OFF.</summary>
        public const string CombatArchetypes = "cf.combat.archetypes";

        /// <summary>cf.combat.attackTokens — SY-C23 attack tokens. Default OFF.</summary>
        public const string CombatAttackTokens = "cf.combat.attackTokens";

        /// <summary>cf.combat.projectiles — SY-C25 ranged projectiles. Default OFF.</summary>
        public const string CombatProjectiles = "cf.combat.projectiles";

        /// <summary>cf.mature.notice — MA-11 first-launch mature notice. Default OFF.</summary>
        public const string MatureNotice = "cf.mature.notice";

        /// <summary>cf.social.reportBlockMute — MA-08 in-world report/block/mute. Default OFF.</summary>
        public const string SocialReportBlockMute = "cf.social.reportBlockMute";

        /// <summary>cf.net.restRetry — SY-G05 REST helper retry/offline policy. Default OFF.</summary>
        public const string NetRestRetry = "cf.net.restRetry";

        /// <summary>cf.net.systemClient — Pass 2 Unity concordia:system client master gate. Default OFF: flag-off sends nothing, legacy paths unchanged. Per-system catalog flag must also be on.</summary>
        public const string NetSystemClient = "cf.net.systemClient";

        /// <summary>cf.gear.inventoryModel — SY-G01 inventory model. Default OFF.</summary>
        public const string GearInventoryModel = "cf.gear.inventoryModel";

        /// <summary>cf.gear.equipmentSlots — SY-G03 equipment slots. Default OFF.</summary>
        public const string GearEquipmentSlots = "cf.gear.equipmentSlots";

        /// <summary>cf.gear.tooltips — SY-G04 tooltips + affixes. Default OFF.</summary>
        public const string GearTooltips = "cf.gear.tooltips";

        /// <summary>cf.gear.inventorySync — SY-G06 server inventory sync. Default OFF.</summary>
        public const string GearInventorySync = "cf.gear.inventorySync";

        /// <summary>cf.gear.containers — SY-G08 containers. Default OFF.</summary>
        public const string GearContainers = "cf.gear.containers";

        /// <summary>cf.gear.forgePanel — SY-G09 forge/fabrication panel. Default OFF.</summary>
        public const string GearForgePanel = "cf.gear.forgePanel";

        /// <summary>cf.gear.craftPath — SY-G10 server craft path. Default OFF.</summary>
        public const string GearCraftPath = "cf.gear.craftPath";

        /// <summary>cf.gear.gatheringNodes — SY-G13 gathering nodes (all lands). Default OFF.</summary>
        public const string GearGatheringNodes = "cf.gear.gatheringNodes";

        /// <summary>cf.gear.cooking — SY-G14 cooking. Default OFF.</summary>
        public const string GearCooking = "cf.gear.cooking";

        /// <summary>cf.quest.journal — AD-A02 quest journal. Default OFF.</summary>
        public const string QuestJournal = "cf.quest.journal";

        /// <summary>cf.quest.tracker — AD-A03 tracker + waypoints. Default OFF.</summary>
        public const string QuestTracker = "cf.quest.tracker";

        /// <summary>cf.quest.giverMarkers — AD-A04 quest givers marked. Default OFF.</summary>
        public const string QuestGiverMarkers = "cf.quest.giverMarkers";

        /// <summary>cf.quest.sync — AD-A05 server quest sync. Default OFF.</summary>
        public const string QuestSync = "cf.quest.sync";

        /// <summary>cf.quest.authority — AD-01 quest authority unification. Default OFF.</summary>
        public const string QuestAuthority = "cf.quest.authority";

        /// <summary>cf.quest.defeat — AD-A13 defeat (server-confirmed). Default OFF.</summary>
        public const string QuestDefeat = "cf.quest.defeat";

        /// <summary>cf.quest.dialogue — AD-A21 dialogue panel. Default OFF.</summary>
        public const string QuestDialogue = "cf.quest.dialogue";

        /// <summary>cf.loot.identity — SY-09 loot identity. Default OFF.</summary>
        public const string LootIdentity = "cf.loot.identity";

        /// <summary>cf.loot.drops — SY-C35 loot drops (server only). Default OFF.</summary>
        public const string LootDrops = "cf.loot.drops";

        /// <summary>cf.loot.pickup — SY-G07 loot pickup to inventory. Default OFF.</summary>
        public const string LootPickup = "cf.loot.pickup";

        /// <summary>cf.creative.conkayBridge — CI-08 ConKay Creative-mode bridge. Default OFF.</summary>
        public const string CreativeConkayBridge = "cf.creative.conkayBridge";

        /// <summary>cf.combat.firearms — SY-C36 Firearms (Creative-mode items). Default OFF.</summary>
        public const string CombatFirearms = "cf.combat.firearms";

        /// <summary>cf.combat.spellcasting — SY-C37 Spellcasting. Default OFF.</summary>
        public const string CombatSpellcasting = "cf.combat.spellcasting";

        /// <summary>cf.creative.gunsmithingBench — SY-G11 Gunsmithing bench (Creative mode). Default OFF.</summary>
        public const string CreativeGunsmithingBench = "cf.creative.gunsmithingBench";

        /// <summary>cf.creative.spellcraftingDesk — SY-G12 Spellcrafting desk. Default OFF.</summary>
        public const string CreativeSpellcraftingDesk = "cf.creative.spellcraftingDesk";

        /// <summary>cf.mature.ragdolls — MA-05 Ragdolls (mature-gated). Default OFF.</summary>
        public const string MatureRagdolls = "cf.mature.ragdolls";

        /// <summary>cf.mature.corpses — MA-06 Death presentation + corpses. Default OFF.</summary>
        public const string MatureCorpses = "cf.mature.corpses";

        /// <summary>cf.mature.deathRespawn — SY-C17 Death & respawn flow (mature). Default OFF.</summary>
        public const string MatureDeathRespawn = "cf.mature.deathRespawn";

        /// <summary>cf.combat.skillSheetCounts — SY-C38 Combat counts on skill sheet. Default OFF.</summary>
        public const string CombatSkillSheetCounts = "cf.combat.skillSheetCounts";

        /// <summary>cf.anim.validationPass — AN-F24 Animation validation pass. Default OFF.</summary>
        public const string AnimValidationPass = "cf.anim.validationPass";

        /// <summary>cf.mature.courtHubGoreGuard — MA-10 Court/Hub gore regression. Default OFF.</summary>
        public const string MatureCourtHubGoreGuard = "cf.mature.courtHubGoreGuard";

        /// <summary>cf.core.contentPacks — SY-01 GameplayCore content packs. Default OFF.</summary>
        public const string CoreContentPacks = "cf.core.contentPacks";

        /// <summary>cf.combat.unifiedDefense — SY-10 Retire CombatDefenseEvaluator. Default OFF.</summary>
        public const string CombatUnifiedDefense = "cf.combat.unifiedDefense";

        /// <summary>cf.core.tunyaSliceVerify — SY-03 Tunya Golden Slice runtime re-verify. Default OFF.</summary>
        public const string CoreTunyaSliceVerify = "cf.core.tunyaSliceVerify";

        /// <summary>cf.audio.combatMixer — AU-P04 Combat audio + mixer. Default OFF.</summary>
        public const string AudioCombatMixer = "cf.audio.combatMixer";

        /// <summary>cf.combat.weaponTrails — AR-P02 Weapon trails. Default OFF.</summary>
        public const string CombatWeaponTrails = "cf.combat.weaponTrails";

        /// <summary>cf.quest.observeObjective — AD-A06 Observe objective. Default OFF.</summary>
        public const string QuestObserveObjective = "cf.quest.observeObjective";

        /// <summary>cf.quest.relicAnyOfTravel — AD-A07 Relic / any_of / travel objectives. Default OFF.</summary>
        public const string QuestRelicAnyOfTravel = "cf.quest.relicAnyOfTravel";

        /// <summary>cf.play.progressionSlot — AD-A32 Progression slot (Play check). Default OFF.</summary>
        public const string PlayProgressionSlot = "cf.play.progressionSlot";

        /// <summary>cf.ui.colorblindPalettes — AU-P13 Colorblind palettes. Default OFF.</summary>
        public const string UiColorblindPalettes = "cf.ui.colorblindPalettes";

        /// <summary>cf.hub.organicPlacement — CP-06 Organic placement tables (125). Default OFF.</summary>
        public const string HubOrganicPlacement = "cf.hub.organicPlacement";

        /// <summary>cf.hub.hubkitFamilies — CP-08 HubKit family classification. Default OFF.</summary>
        public const string HubHubkitFamilies = "cf.hub.hubkitFamilies";

        /// <summary>cf.hub.metro — WF-W02 Hub metro from server layout. Default OFF.</summary>
        public const string HubMetro = "cf.hub.metro";

        /// <summary>cf.hub.crownRoads — WF-W11 Crown Roads + wayposts. Default OFF.</summary>
        public const string HubCrownRoads = "cf.hub.crownRoads";

        /// <summary>cf.hub.gateTransition — WF-12 Gate transition + Sere waystone. Default OFF.</summary>
        public const string HubGateTransition = "cf.hub.gateTransition";

        /// <summary>cf.hub.travelBook — WF-W30 Discovered gates + TravelBook. Default OFF.</summary>
        public const string HubTravelBook = "cf.hub.travelBook";

        /// <summary>cf.hub.marketPlaza — CP-W03 Market + plaza districts (stalls, storefront anchors). Default OFF.</summary>
        public const string HubMarketPlaza = "cf.hub.marketPlaza";

        /// <summary>cf.hub.academyObservatory — CP-W04 Academy + observatory districts. Default OFF.</summary>
        public const string HubAcademyObservatory = "cf.hub.academyObservatory";

        /// <summary>cf.hub.industrialDistricts — CP-W05 Industrial + riverside + landing + forge + Creative bench. Default OFF.</summary>
        public const string HubIndustrialDistricts = "cf.hub.industrialDistricts";

        /// <summary>cf.hub.zones — CP-W06 Hub zones. Default OFF.</summary>
        public const string HubZones = "cf.hub.zones";

        /// <summary>cf.hub.towns — CP-W07 Hub towns (4) with district roles. Default OFF.</summary>
        public const string HubTowns = "cf.hub.towns";

        /// <summary>cf.hub.worldMap — AU-W31 World map + minimap markers. Default OFF.</summary>
        public const string HubWorldMap = "cf.hub.worldMap";

        /// <summary>cf.assets.familyResolver — AR-12 One family resolver. Default OFF.</summary>
        public const string AssetsFamilyResolver = "cf.assets.familyResolver";

        /// <summary>cf.anim.npcBodies — AN-02 Mixamo characters to NPC bodies. Default OFF.</summary>
        public const string AnimNpcBodies = "cf.anim.npcBodies";

        /// <summary>cf.anim.emotes — AN-09 Social / emotes. Default OFF.</summary>
        public const string AnimEmotes = "cf.anim.emotes";

        /// <summary>cf.perf.heapDownloadBudget — PF-06 Heap + download budget. Default OFF.</summary>
        public const string PerfHeapDownloadBudget = "cf.perf.heapDownloadBudget";

        /// <summary>cf.perf.webgpuSpike — PF-04 WebGPU spike. Default OFF.</summary>
        public const string PerfWebgpuSpike = "cf.perf.webgpuSpike";

        /// <summary>cf.perf.threadsSpike — PF-05 Threads spike (COOP/COEP). Default OFF.</summary>
        public const string PerfThreadsSpike = "cf.perf.threadsSpike";

        /// <summary>cf.perf.rendererReduction — PF-P08 Renderer reduction. Default OFF.</summary>
        public const string PerfRendererReduction = "cf.perf.rendererReduction";

        /// <summary>cf.perf.skinnedLod — PF-P09 Skinned NPC LOD + animator culling. Default OFF.</summary>
        public const string PerfSkinnedLod = "cf.perf.skinnedLod";

        /// <summary>cf.mature.woundStates — MA-03 Wound states. Default OFF.</summary>
        public const string MatureWoundStates = "cf.mature.woundStates";

        /// <summary>cf.economy.worldMarketSparks — CI-02 World market to Sparks. Default OFF.</summary>
        public const string EconomyWorldMarketSparks = "cf.economy.worldMarketSparks";

        /// <summary>cf.economy.servicesSparks — CI-15 Services/repair/rewards to Sparks. Default OFF.</summary>
        public const string EconomyServicesSparks = "cf.economy.servicesSparks";

        /// <summary>cf.economy.worldMarketScreen — CI-G15 World market screen (Sparks). Default OFF.</summary>
        public const string EconomyWorldMarketScreen = "cf.economy.worldMarketScreen";

        /// <summary>cf.economy.dualWalletHud — CI-G16 Dual wallet HUD. Default OFF.</summary>
        public const string EconomyDualWalletHud = "cf.economy.dualWalletHud";

        /// <summary>cf.economy.dtuWorldObjects — CI-05 DTUs as in-world objects. Default OFF.</summary>
        public const string EconomyDtuWorldObjects = "cf.economy.dtuWorldObjects";

        /// <summary>cf.economy.evoAssetProvenance — CI-06 Crafted/looted to evo-asset. Default OFF.</summary>
        public const string EconomyEvoAssetProvenance = "cf.economy.evoAssetProvenance";

        /// <summary>cf.economy.spellbookDtu — CI-07 Spell-book DTU publish/sell/use. Default OFF.</summary>
        public const string EconomySpellbookDtu = "cf.economy.spellbookDtu";

        /// <summary>cf.economy.housing — CI-09 Housing. Default OFF.</summary>
        public const string EconomyHousing = "cf.economy.housing";

        /// <summary>cf.economy.lensDistricts — CI-11 Lens districts + portals. Default OFF.</summary>
        public const string EconomyLensDistricts = "cf.economy.lensDistricts";

        /// <summary>cf.hud.caravanTrade — SY-G17 Caravans and trade HUD. Default OFF.</summary>
        public const string HudCaravanTrade = "cf.hud.caravanTrade";

        /// <summary>cf.standing.panel — AD-A25 Standing panel per country. Default OFF.</summary>
        public const string StandingPanel = "cf.standing.panel";

        /// <summary>cf.standing.effects — AD-A26 Reputation effects. Default OFF.</summary>
        public const string StandingEffects = "cf.standing.effects";

        /// <summary>cf.play.skillSheet — AD-A31 Skill sheet upgrade. Default OFF.</summary>
        public const string PlaySkillSheet = "cf.play.skillSheet";

        /// <summary>cf.play.progressionPresentation — SY-02 Progression presentation server-driven. Default OFF.</summary>
        public const string PlayProgressionPresentation = "cf.play.progressionPresentation";

        /// <summary>cf.audio.uiSounds — AU-P05 UI sounds. Default OFF.</summary>
        public const string AudioUiSounds = "cf.audio.uiSounds";

        /// <summary>cf.audio.subtitles — AU-P12 Subtitles + text scale. Default OFF.</summary>
        public const string AudioSubtitles = "cf.audio.subtitles";

        /// <summary>cf.audio.reducedMotionAudit — AU-P14 Reduced-motion audit. Default OFF.</summary>
        public const string AudioReducedMotionAudit = "cf.audio.reducedMotionAudit";

        /// <summary>cf.quest.stealthTraverse — AD-A08 stealth_traverse objective. Default OFF.</summary>
        public const string QuestStealthTraverse = "cf.quest.stealthTraverse";

        /// <summary>cf.quest.timeWindow — AD-A09 time_window objective. Default OFF.</summary>
        public const string QuestTimeWindow = "cf.quest.timeWindow";

        /// <summary>cf.quest.branchClue — AD-A10 branch_decision + perceive_clue. Default OFF.</summary>
        public const string QuestBranchClue = "cf.quest.branchClue";

        /// <summary>cf.quest.craftObjectives — AD-A11 craft/cook/consume/gather objectives. Default OFF.</summary>
        public const string QuestCraftObjectives = "cf.quest.craftObjectives";

        /// <summary>cf.quest.attendEvent — AD-A12 attend_event objective. Default OFF.</summary>
        public const string QuestAttendEvent = "cf.quest.attendEvent";

        /// <summary>cf.quest.hubStories — AD-A16 Hub stories. Default OFF.</summary>
        public const string QuestHubStories = "cf.quest.hubStories";

        /// <summary>cf.quest.dialogueTrees — AD-A22 Authored dialogue trees + S24. Default OFF.</summary>
        public const string QuestDialogueTrees = "cf.quest.dialogueTrees";

        /// <summary>cf.world.npcSchedules — AD-A23 NPC schedules S11. Default OFF.</summary>
        public const string WorldNpcSchedules = "cf.world.npcSchedules";

        /// <summary>cf.world.ambientDensity — AD-A24 Ambient life density. Default OFF.</summary>
        public const string WorldAmbientDensity = "cf.world.ambientDensity";

        /// <summary>cf.world.livingLoop — AD-02 Living loop generalized. Default OFF.</summary>
        public const string WorldLivingLoop = "cf.world.livingLoop";

        /// <summary>cf.content.heroArchetypes — CP-09 Hero archetypes + KayKit undead. Default OFF.</summary>
        public const string ContentHeroArchetypes = "cf.content.heroArchetypes";

        /// <summary>cf.play.characterCreator — AU-04 Character creator + HUD unification. Default OFF.</summary>
        public const string PlayCharacterCreator = "cf.play.characterCreator";

        /// <summary>cf.anim.creatureRigAudit — AN-06 Creature rig audit + retarget. Default OFF.</summary>
        public const string AnimCreatureRigAudit = "cf.anim.creatureRigAudit";

        /// <summary>cf.anim.creatureLocomotion — AN-F20 Creature locomotion families. Default OFF.</summary>
        public const string AnimCreatureLocomotion = "cf.anim.creatureLocomotion";

        /// <summary>cf.mature.creatureGore — MA-07 Creature gore by family. Default OFF.</summary>
        public const string MatureCreatureGore = "cf.mature.creatureGore";

        /// <summary>cf.content.meshyPlacement — CP-07 Meshy placement tables (66). Default OFF.</summary>
        public const string ContentMeshyPlacement = "cf.content.meshyPlacement";

        /// <summary>cf.content.creaturesCompile — CP-05 Creatures/bosses to creatures.json + spawn tables. Default OFF.</summary>
        public const string ContentCreaturesCompile = "cf.content.creaturesCompile";

        /// <summary>cf.play.bestiaryRuinsHub — SY-C26 Ruins + Hub fauna bestiary. Default OFF.</summary>
        public const string PlayBestiaryRuinsHub = "cf.play.bestiaryRuinsHub";

        /// <summary>cf.play.bestiarySunderingTunya — SY-C27 Sundering + Tunya bestiary. Default OFF.</summary>
        public const string PlayBestiarySunderingTunya = "cf.play.bestiarySunderingTunya";

        /// <summary>cf.content.interiorGrammar — CP-INT-01 Interior room grammar S9. Default OFF.</summary>
        public const string ContentInteriorGrammar = "cf.content.interiorGrammar";

        /// <summary>cf.content.ruinsSettlements — CP-W12 Sovereign Ruins 6 settlements. Default OFF.</summary>
        public const string ContentRuinsSettlements = "cf.content.ruinsSettlements";

        /// <summary>cf.content.sunderingSettlements — CP-W13 The Sundering 8 settlements. Default OFF.</summary>
        public const string ContentSunderingSettlements = "cf.content.sunderingSettlements";

        /// <summary>cf.content.roomProps — CP-INT-02 Room props dressing (S10). Default OFF.</summary>
        public const string ContentRoomProps = "cf.content.roomProps";

        /// <summary>cf.content.capitalInteriors — CP-W21 Interiors, capitals part 1 (S8). Default OFF.</summary>
        public const string ContentCapitalInteriors = "cf.content.capitalInteriors";

        /// <summary>cf.world.hlodImpostor — WF-06 HLOD + impostor bake. Default OFF.</summary>
        public const string WorldHlodImpostor = "cf.world.hlodImpostor";

        /// <summary>cf.world.scatterInstancing — WF-07 GPU-instanced vegetation/scatter. Default OFF.</summary>
        public const string WorldScatterInstancing = "cf.world.scatterInstancing";

        /// <summary>cf.world.navTiles — WF-08 Per-tile NavMesh. Default OFF.</summary>
        public const string WorldNavTiles = "cf.world.navTiles";

        /// <summary>cf.world.waterCoasts — WF-11 Water, rivers, coasts. Default OFF.</summary>
        public const string WorldWaterCoasts = "cf.world.waterCoasts";

        /// <summary>cf.world.streetGrid — WF-W23 Street-grid generator. Default OFF.</summary>
        public const string WorldStreetGrid = "cf.world.streetGrid";

        /// <summary>cf.world.regionalRoads — WF-W24 Regional roads (a). Default OFF.</summary>
        public const string WorldRegionalRoads = "cf.world.regionalRoads";

        /// <summary>cf.content.grokQuestImport — CP-04 Grok side quests to quest content. Default OFF.</summary>
        public const string ContentGrokQuestImport = "cf.content.grokQuestImport";

        /// <summary>cf.content.activityDensity — CP-10 Activity density compiler. Default OFF.</summary>
        public const string ContentActivityDensity = "cf.content.activityDensity";

        /// <summary>cf.content.wildernessPois — CP-W26 Wilderness POIs (a). Default OFF.</summary>
        public const string ContentWildernessPois = "cf.content.wildernessPois";

        /// <summary>cf.hud.bossPresenter — SY-C31 Boss presenter + bar. Default OFF.</summary>
        public const string HudBossPresenter = "cf.hud.bossPresenter";

        /// <summary>cf.combat.hollowWarden — SY-C32 The Hollow Warden. Default OFF.</summary>
        public const string CombatHollowWarden = "cf.combat.hollowWarden";

        /// <summary>cf.play.dungeonHold — AD-A29 Dungeon hold flow. Default OFF.</summary>
        public const string PlayDungeonHold = "cf.play.dungeonHold";

        /// <summary>cf.play.hordeExtraction — AD-A30 Horde / extraction runs. Default OFF.</summary>
        public const string PlayHordeExtraction = "cf.play.hordeExtraction";

        /// <summary>cf.world.packHorse — SY-W33 Pack horse (lead). Default OFF.</summary>
        public const string WorldPackHorse = "cf.world.packHorse";

        /// <summary>cf.world.hitchedWagon — SY-W34 Hitched wagon. Default OFF.</summary>
        public const string WorldHitchedWagon = "cf.world.hitchedWagon";

        /// <summary>cf.creative.throwables — SY-04 Explosives/throwables (Creative). Default OFF.</summary>
        public const string CreativeThrowables = "cf.creative.throwables";

        /// <summary>cf.content.tunyaSettlements — CP-W14 Tunya: 12. Default OFF.</summary>
        public const string ContentTunyaSettlements = "cf.content.tunyaSettlements";

        /// <summary>cf.content.crimeSettlements — CP-W15 Crime World: 7. Default OFF.</summary>
        public const string ContentCrimeSettlements = "cf.content.crimeSettlements";

        /// <summary>cf.content.gridSettlements — CP-W16 The Grid: 7. Default OFF.</summary>
        public const string ContentGridSettlements = "cf.content.gridSettlements";

        /// <summary>cf.play.bestiaryCrimeGrid — SY-C28 Crime + Grid bestiary. Default OFF.</summary>
        public const string PlayBestiaryCrimeGrid = "cf.play.bestiaryCrimeGrid";

        /// <summary>cf.play.bestiaryDawnFrontier — SY-C29 Dawn + Frontier bestiary. Default OFF.</summary>
        public const string PlayBestiaryDawnFrontier = "cf.play.bestiaryDawnFrontier";

        /// <summary>cf.assets.primReplacement — AR-14 Replace continent prim Presents (S6). Default OFF.</summary>
        public const string AssetsPrimReplacement = "cf.assets.primReplacement";

        /// <summary>cf.content.frontierSettlements — CP-W17 The Frontier. Default OFF.</summary>
        public const string ContentFrontierSettlements = "cf.content.frontierSettlements";

        /// <summary>cf.content.dawnSettlements — CP-W18 The Permanent Dawn. Default OFF.</summary>
        public const string ContentDawnSettlements = "cf.content.dawnSettlements";

        /// <summary>cf.content.crucibleSettlements — CP-W19 The Crucible. Default OFF.</summary>
        public const string ContentCrucibleSettlements = "cf.content.crucibleSettlements";

        /// <summary>cf.content.sereSettlements — CP-W20 Sere. Default OFF.</summary>
        public const string ContentSereSettlements = "cf.content.sereSettlements";

        /// <summary>cf.content.capitalInteriorsPart2 — CP-W22 Interiors part 2 + Seven Spokes Inn. Default OFF.</summary>
        public const string ContentCapitalInteriorsPart2 = "cf.content.capitalInteriorsPart2";

        /// <summary>cf.content.wildernessPoisB — CP-W27 Wilderness POIs (b). Default OFF.</summary>
        public const string ContentWildernessPoisB = "cf.content.wildernessPoisB";

        /// <summary>cf.world.regionalRoadsB — WF-W25 Regional roads (b). Default OFF.</summary>
        public const string WorldRegionalRoadsB = "cf.world.regionalRoadsB";

        /// <summary>cf.play.bestiaryCrucibleSere — SY-C30 Crucible + Sere bestiary. Default OFF.</summary>
        public const string PlayBestiaryCrucibleSere = "cf.play.bestiaryCrucibleSere";

        /// <summary>cf.combat.tideColossus — SY-C33 Tide Colossus. Default OFF.</summary>
        public const string CombatTideColossus = "cf.combat.tideColossus";

        /// <summary>cf.play.worldBossSpawns — SY-C34 World boss spawns + Dawn nemesis. Default OFF.</summary>
        public const string PlayWorldBossSpawns = "cf.play.worldBossSpawns";

        /// <summary>cf.quest.mainArc — AD-06 Main arc completion (incl. Sere). Default OFF.</summary>
        public const string QuestMainArc = "cf.quest.mainArc";

        /// <summary>cf.play.crimeHeat — AD-A27 Crime heat. Default OFF.</summary>
        public const string PlayCrimeHeat = "cf.play.crimeHeat";

        /// <summary>cf.play.factionWarsVisible — AD-A28 Faction wars visible. Default OFF.</summary>
        public const string PlayFactionWarsVisible = "cf.play.factionWarsVisible";

        /// <summary>cf.quest.frontierRuinsChains — AD-A17 Frontier + Ruins quest chains. Default OFF.</summary>
        public const string QuestFrontierRuinsChains = "cf.quest.frontierRuinsChains";

        /// <summary>cf.quest.crimeGridChains — AD-A18 Crime + Grid quest chains. Default OFF.</summary>
        public const string QuestCrimeGridChains = "cf.quest.crimeGridChains";

        /// <summary>cf.quest.sunderingDawnChains — AD-A19 Sundering + Dawn quest chains. Default OFF.</summary>
        public const string QuestSunderingDawnChains = "cf.quest.sunderingDawnChains";

        /// <summary>cf.quest.crucibleTunyaSereChains — AD-A20 Crucible + Tunya + Sere quest chains. Default OFF.</summary>
        public const string QuestCrucibleTunyaSereChains = "cf.quest.crucibleTunyaSereChains";

        /// <summary>cf.city.guildHalls — CI-10 Guild halls. Default OFF.</summary>
        public const string CityGuildHalls = "cf.city.guildHalls";

        /// <summary>cf.city.streamScreens — CI-12 City stream screens. Default OFF.</summary>
        public const string CityStreamScreens = "cf.city.streamScreens";

        /// <summary>cf.city.minigames — CI-13 Minigames registry + state. Default OFF.</summary>
        public const string CityMinigames = "cf.city.minigames";

        /// <summary>cf.economy.concordExchange — CI-16 Concord Exchange + lens marketplace. Default OFF.</summary>
        public const string EconomyConcordExchange = "cf.economy.concordExchange";

        /// <summary>cf.economy.blackMarketCrime — CI-14 Black market (Crime World). Default OFF.</summary>
        public const string EconomyBlackMarketCrime = "cf.economy.blackMarketCrime";

        /// <summary>cf.mature.ratingSelfAssessment — MA-09 Rating self-assessment. Default OFF.</summary>
        public const string MatureRatingSelfAssessment = "cf.mature.ratingSelfAssessment";

        /// <summary>cf.audio.ambientPerLand — AU-P06 Ambient audio per land. Default OFF.</summary>
        public const string AudioAmbientPerLand = "cf.audio.ambientPerLand";

        /// <summary>cf.audio.musicSourcing — AU-01 Music sourcing (no fake score). Default OFF.</summary>
        public const string AudioMusicSourcing = "cf.audio.musicSourcing";

        /// <summary>cf.world.legacyRingRetirement — WF-13 Legacy ring retirement path. Default OFF.</summary>
        public const string WorldLegacyRingRetirement = "cf.world.legacyRingRetirement";

        /// <summary>cf.vehicle.meshPipeline — SY-06 Vehicle meshes FLUX to TRELLIS pipeline. Default OFF.</summary>
        public const string VehicleMeshPipeline = "cf.vehicle.meshPipeline";

        /// <summary>cf.vehicle.groundVehicles — SY-W35 Ground vehicles. Default OFF.</summary>
        public const string VehicleGroundVehicles = "cf.vehicle.groundVehicles";

        /// <summary>cf.vehicle.mountsPerLand — SY-05 Mounts per land. Default OFF.</summary>
        public const string VehicleMountsPerLand = "cf.vehicle.mountsPerLand";

        /// <summary>cf.world.jobsOccupations — SY-07 Jobs, occupations, world-sim surfaces. Default OFF.</summary>
        public const string WorldJobsOccupations = "cf.world.jobsOccupations";

        /// <summary>cf.world.worldLawMechanics — SY-08 WorldLaw mechanics per land. Default OFF.</summary>
        public const string WorldWorldLawMechanics = "cf.world.worldLawMechanics";

        /// <summary>cf.net.aoiInterest — WF-09 Server interest management (AOI). Default OFF.</summary>
        public const string NetAoiInterest = "cf.net.aoiInterest";

        /// <summary>cf.net.movementAuthority — WF-10 Server cell/terrain movement authority. Default OFF.</summary>
        public const string NetMovementAuthority = "cf.net.movementAuthority";

        /// <summary>cf.net.remotePlayers — MU-M02 Remote players. Default OFF.</summary>
        public const string NetRemotePlayers = "cf.net.remotePlayers";

        /// <summary>cf.ui.nameplates — MU-M03 Nameplates + report/block menu. Default OFF.</summary>
        public const string UiNameplates = "cf.ui.nameplates";

        /// <summary>cf.combat.remotePresentation — MU-M04 Remote combat presentation. Default OFF.</summary>
        public const string CombatRemotePresentation = "cf.combat.remotePresentation";

        /// <summary>cf.social.chatPanel — MU-M05 Chat panel (REQ-1). Default OFF.</summary>
        public const string SocialChatPanel = "cf.social.chatPanel";

        /// <summary>cf.social.partyInvite — MU-M06 Party invite. Default OFF.</summary>
        public const string SocialPartyInvite = "cf.social.partyInvite";

        /// <summary>cf.ui.partyHud — MU-M07 Party HUD. Default OFF.</summary>
        public const string UiPartyHud = "cf.ui.partyHud";

        /// <summary>cf.net.presenceVisibility — MU-M09 Visibility + presence. Default OFF.</summary>
        public const string NetPresenceVisibility = "cf.net.presenceVisibility";

        /// <summary>cf.net.loadBots — MU-01 Load bots + capacity numbers. Default OFF.</summary>
        public const string NetLoadBots = "cf.net.loadBots";

        /// <summary>cf.net.antiCheat — MU-02 Anti-cheat basics. Default OFF.</summary>
        public const string NetAntiCheat = "cf.net.antiCheat";

        /// <summary>cf.social.partyDungeon — MU-M08 Party dungeon. Default OFF.</summary>
        public const string SocialPartyDungeon = "cf.social.partyDungeon";

        /// <summary>cf.net.twoClientTest — MU-M10 Two-client test, automated (REQ-4). Default OFF.</summary>
        public const string NetTwoClientTest = "cf.net.twoClientTest";

        /// <summary>cf.net.overflowInstances — MU-05 Overflow instances per cell. Default OFF.</summary>
        public const string NetOverflowInstances = "cf.net.overflowInstances";

        /// <summary>cf.net.gate6Checklist — GATE-6 M6 gate (QA-6) headless half. Default OFF.</summary>
        public const string NetGate6Checklist = "cf.net.gate6Checklist";

        /// <summary>cf.content.companionsContent — CP-11 companions content S22. Default OFF.</summary>
        public const string ContentCompanionsContent = "cf.content.companionsContent";

        /// <summary>cf.content.raidRoster — CP-12 raid roster content S23. Default OFF.</summary>
        public const string ContentRaidRoster = "cf.content.raidRoster";

        /// <summary>cf.play.dungeonRoster — AD-03 dungeon roster ~35. Default OFF.</summary>
        public const string PlayDungeonRoster = "cf.play.dungeonRoster";

        /// <summary>cf.play.raids — AD-04 raids S23. Default OFF.</summary>
        public const string PlayRaids = "cf.play.raids";

        /// <summary>cf.play.companions — AD-05 companions S22. Default OFF.</summary>
        public const string PlayCompanions = "cf.play.companions";

        /// <summary>cf.perf.cloudStreamingSpike — PF-08 cloud streaming spike. Default OFF.</summary>
        public const string PerfCloudStreamingSpike = "cf.perf.cloudStreamingSpike";

        /// <summary>cf.ui.localization — AU-02 localization framework. Default OFF.</summary>
        public const string UiLocalization = "cf.ui.localization";

        /// <summary>cf.ui.accessibilityAudit — AU-03 accessibility + presentation pass. Default OFF.</summary>
        public const string UiAccessibilityAudit = "cf.ui.accessibilityAudit";

        static readonly Dictionary<string, bool> Defaults = new Dictionary<string, bool>
        {
            { LocomotionPolish, true },
            { SettingsTabs, false },
            { Mature, false },
            { CombatServerAuthority, false },
            { NetLivingHub, true },
            { SaveServerFirst, false },
            { SaveAutosave, false },
            { SavePlayerState, false },
            { EconVendors, false },
            { EconStores, false },
            { MmoHud, false },
            { MmoResume, false },
            { MmoSingleStream, false },
            { QualityProfiles, false },
            { WorldCells, false },
            { WorldAddressables, false },
            { AnimJumpFallLand, false },
            { AnimCrouch, false },
            { AnimSwim, false },
            { AnimSocial, false },
            { AnimCombat, false },
            { PerfProbe, false },
            { CombatStamina, false },
            { CombatOneHitPerSwing, false },
            { CombatUnifiedTarget, false },
            { AudioFootsteps, false },
            { AnimNpcJobs, false },
            { AnimWeaponSets, false },
            { WorldWeather, false },
            { WorldDayNight, false },
            { InputGamepadLook, false },
            { FeelShakeSettings, false },
            { CombatWeaponSwitch, false },
            { CombatBlockArc, false },
            { CombatParry, false },
            { CombatPerilCounters, false },
            { CombatPoise, false },
            { FeelHitstop, false },
            { CombatLockOn, false },
            { CombatAimAssist, false },
            { HudEnemyHealthBars, false },
            { HudDamageNumbers, false },
            { HudPlayerVitals, false },
            { CombatCourtRefusal, false },
            { CombatStableHostileIds, false },
            { CombatEventConsumer, false },
            { CombatArchetypes, false },
            { CombatAttackTokens, false },
            { CombatProjectiles, false },
            { MatureNotice, false },
            { SocialReportBlockMute, false },
            { NetRestRetry, false },
            { NetSystemClient, false },
            { GearInventoryModel, false },
            { GearEquipmentSlots, false },
            { GearTooltips, false },
            { GearInventorySync, false },
            { GearContainers, false },
            { GearForgePanel, false },
            { GearCraftPath, false },
            { GearGatheringNodes, false },
            { GearCooking, false },
            { QuestJournal, false },
            { QuestTracker, false },
            { QuestGiverMarkers, false },
            { QuestSync, false },
            { QuestAuthority, false },
            { QuestDefeat, false },
            { QuestDialogue, false },
            { LootIdentity, false },
            { LootDrops, false },
            { LootPickup, false },
            { CreativeConkayBridge, false },
            { CombatFirearms, false },
            { CombatSpellcasting, false },
            { CreativeGunsmithingBench, false },
            { CreativeSpellcraftingDesk, false },
            { MatureRagdolls, false },
            { MatureCorpses, false },
            { MatureDeathRespawn, false },
            { CombatSkillSheetCounts, false },
            { AnimValidationPass, false },
            { MatureCourtHubGoreGuard, false },
            { CoreContentPacks, false },
            { CombatUnifiedDefense, false },
            { CoreTunyaSliceVerify, false },
            { AudioCombatMixer, false },
            { CombatWeaponTrails, false },
            { QuestObserveObjective, false },
            { QuestRelicAnyOfTravel, false },
            { PlayProgressionSlot, false },
            { UiColorblindPalettes, false },
            { HubOrganicPlacement, false },
            { HubHubkitFamilies, false },
            { HubMetro, false },
            { HubCrownRoads, false },
            { HubGateTransition, false },
            { HubTravelBook, false },
            { HubMarketPlaza, false },
            { HubAcademyObservatory, false },
            { HubIndustrialDistricts, false },
            { HubZones, false },
            { HubTowns, false },
            { HubWorldMap, false },
            { AssetsFamilyResolver, false },
            { AnimNpcBodies, false },
            { AnimEmotes, false },
            { PerfHeapDownloadBudget, false },
            { PerfWebgpuSpike, false },
            { PerfThreadsSpike, false },
            { PerfRendererReduction, false },
            { PerfSkinnedLod, false },
            { MatureWoundStates, false },
            { EconomyWorldMarketSparks, false },
            { EconomyServicesSparks, false },
            { EconomyWorldMarketScreen, false },
            { EconomyDualWalletHud, false },
            { EconomyDtuWorldObjects, false },
            { EconomyEvoAssetProvenance, false },
            { EconomySpellbookDtu, false },
            { EconomyHousing, false },
            { EconomyLensDistricts, false },
            { HudCaravanTrade, false },
            { StandingPanel, false },
            { StandingEffects, false },
            { PlaySkillSheet, false },
            { PlayProgressionPresentation, false },
            { AudioUiSounds, false },
            { AudioSubtitles, false },
            { AudioReducedMotionAudit, false },
            { QuestStealthTraverse, false },
            { QuestTimeWindow, false },
            { QuestBranchClue, false },
            { QuestCraftObjectives, false },
            { QuestAttendEvent, false },
            { QuestHubStories, false },
            { QuestDialogueTrees, false },
            { WorldNpcSchedules, false },
            { WorldAmbientDensity, false },
            { WorldLivingLoop, false },
            { ContentHeroArchetypes, false },
            { PlayCharacterCreator, false },
            { AnimCreatureRigAudit, false },
            { AnimCreatureLocomotion, false },
            { MatureCreatureGore, false },
            { ContentMeshyPlacement, false },
            { ContentCreaturesCompile, false },
            { PlayBestiaryRuinsHub, false },
            { PlayBestiarySunderingTunya, false },
            { ContentInteriorGrammar, false },
            { ContentRuinsSettlements, false },
            { ContentSunderingSettlements, false },
            { ContentRoomProps, false },
            { ContentCapitalInteriors, false },
            { WorldHlodImpostor, false },
            { WorldScatterInstancing, false },
            { WorldNavTiles, false },
            { WorldWaterCoasts, false },
            { WorldStreetGrid, false },
            { WorldRegionalRoads, false },
            { ContentGrokQuestImport, false },
            { ContentActivityDensity, false },
            { ContentWildernessPois, false },
            { HudBossPresenter, false },
            { CombatHollowWarden, false },
            { PlayDungeonHold, false },
            { PlayHordeExtraction, false },
            { WorldPackHorse, false },
            { WorldHitchedWagon, false },
            { CreativeThrowables, false },
            { ContentTunyaSettlements, false },
            { ContentCrimeSettlements, false },
            { ContentGridSettlements, false },
            { PlayBestiaryCrimeGrid, false },
            { PlayBestiaryDawnFrontier, false },
            { AssetsPrimReplacement, false },
            { ContentFrontierSettlements, false },
            { ContentDawnSettlements, false },
            { ContentCrucibleSettlements, false },
            { ContentSereSettlements, false },
            { ContentCapitalInteriorsPart2, false },
            { ContentWildernessPoisB, false },
            { WorldRegionalRoadsB, false },
            { PlayBestiaryCrucibleSere, false },
            { CombatTideColossus, false },
            { PlayWorldBossSpawns, false },
            { QuestMainArc, false },
            { PlayCrimeHeat, false },
            { PlayFactionWarsVisible, false },
            { QuestFrontierRuinsChains, false },
            { QuestCrimeGridChains, false },
            { QuestSunderingDawnChains, false },
            { QuestCrucibleTunyaSereChains, false },
            { CityGuildHalls, false },
            { CityStreamScreens, false },
            { CityMinigames, false },
            { EconomyConcordExchange, false },
            { EconomyBlackMarketCrime, false },
            { MatureRatingSelfAssessment, false },
            { AudioAmbientPerLand, false },
            { AudioMusicSourcing, false },
            { WorldLegacyRingRetirement, false },
            { VehicleMeshPipeline, false },
            { VehicleGroundVehicles, false },
            { VehicleMountsPerLand, false },
            { WorldJobsOccupations, false },
            { WorldWorldLawMechanics, false },
            { NetAoiInterest, false },
            { NetMovementAuthority, false },
            { NetRemotePlayers, false },
            { UiNameplates, false },
            { CombatRemotePresentation, false },
            { SocialChatPanel, false },
            { SocialPartyInvite, false },
            { UiPartyHud, false },
            { NetPresenceVisibility, false },
            { NetLoadBots, false },
            { NetAntiCheat, false },
            { SocialPartyDungeon, false },
            { NetTwoClientTest, false },
            { NetOverflowInstances, false },
            { NetGate6Checklist, false },
            { ContentCompanionsContent, false },
            { ContentRaidRoster, false },
            { PlayDungeonRoster, false },
            { PlayRaids, false },
            { PlayCompanions, false },
            { PerfCloudStreamingSpike, false },
            { UiLocalization, false },
            { UiAccessibilityAudit, false },
        };

        static readonly Dictionary<string, bool> LocalOverrides = new Dictionary<string, bool>();
        static readonly Dictionary<string, bool> ServerAdvertised = new Dictionary<string, bool>();

        /// <summary>True when the flag resolves on (see the class summary for
        /// the resolution order). Unknown flags are off.</summary>
        public static bool On(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            bool v;
            if (ServerAdvertised.TryGetValue(name, out v)) return v;
            if (LocalOverrides.TryGetValue(name, out v)) return v;
            if (Defaults.TryGetValue(name, out v)) return v;
            return false;
        }

        /// <summary>True when the registry knows this flag at all
        /// (server-advertised, locally overridden, or a shipped default).</summary>
        public static bool IsKnown(string name)
        {
            return IsFlagName(name) &&
                (ServerAdvertised.ContainsKey(name) ||
                 LocalOverrides.ContainsKey(name) ||
                 Defaults.ContainsKey(name));
        }

        /// <summary>
        /// Read a flag with a caller fallback — the shape HUD (P0-11) and
        /// Hostile (P0-14) already call. A known flag resolves through
        /// <see cref="On"/> (server wins); an unknown flag returns the
        /// fallback instead of silently reading as off, so a call site
        /// that must default on can say so. Call sites in tree pass
        /// false, preserving flag-off = legacy behaviour.
        /// </summary>
        public static bool Get(string name, bool fallback)
        {
            return IsKnown(name) ? On(name) : fallback;
        }

        /// <summary>Set the local value of a flag. A server-advertised value
        /// still wins over this (the server is the operator's override).</summary>
        public static void SetLocal(string name, bool value)
        {
            if (!IsFlagName(name)) return;
            LocalOverrides[name] = value;
        }

        /// <summary>True when the server advertised this flag in the hello.</summary>
        public static bool HasServerValue(string name)
        {
            return IsFlagName(name) && ServerAdvertised.ContainsKey(name);
        }

        /// <summary>
        /// Replace the server-advertised set with a hello's advertised flags.
        /// A fresh hello supersedes the last one whole: a flag the new hello
        /// does not advertise falls back to its local value. Entries whose
        /// names are not cf.* flags are ignored.
        /// </summary>
        public static void ApplyServerFlags(IReadOnlyDictionary<string, bool> advertised)
        {
            ServerAdvertised.Clear();
            if (advertised == null) return;
            foreach (var kv in advertised)
            {
                if (IsFlagName(kv.Key)) ServerAdvertised[kv.Key] = kv.Value;
            }
        }

        /// <summary>
        /// Apply a hello frame's flags object from its JSON text, in the
        /// client's hand-rolled scan style (no JSON library on this path —
        /// ConcordClient parses frames the same way). Scans for
        /// "cf.&lt;name&gt;": true|false pairs; an entry whose value is not a
        /// literal boolean is ignored (malformed entries never throw and
        /// never half-apply — the well-formed entries around them still land).
        /// </summary>
        public static void ApplyServerFlagsJson(string flagsJson)
        {
            var parsed = new Dictionary<string, bool>();
            if (!string.IsNullOrEmpty(flagsJson))
            {
                int i = 0;
                while (i < flagsJson.Length)
                {
                    int start = flagsJson.IndexOf("\"cf.", i, StringComparison.Ordinal);
                    if (start < 0) break;
                    int nameEnd = flagsJson.IndexOf('"', start + 1);
                    if (nameEnd < 0) break;
                    string name = flagsJson.Substring(start + 1, nameEnd - start - 1);
                    int p = nameEnd + 1;
                    while (p < flagsJson.Length && (flagsJson[p] == ' ' || flagsJson[p] == '\t')) p++;
                    if (p >= flagsJson.Length || flagsJson[p] != ':')
                    {
                        i = nameEnd + 1;
                        continue;
                    }
                    p++;
                    while (p < flagsJson.Length && (flagsJson[p] == ' ' || flagsJson[p] == '\t')) p++;
                    if (MatchAt(flagsJson, p, "true"))
                    {
                        if (IsFlagName(name)) parsed[name] = true;
                        i = p + 4;
                    }
                    else if (MatchAt(flagsJson, p, "false"))
                    {
                        if (IsFlagName(name)) parsed[name] = false;
                        i = p + 5;
                    }
                    else
                    {
                        // Malformed value (string, number, null, object): skip
                        // the entry, keep scanning after the name.
                        i = nameEnd + 1;
                    }
                }
            }
            ApplyServerFlags(parsed);
        }

        /// <summary>Clear local overrides and the server-advertised set,
        /// back to the shipped defaults. For tests and reconnect hygiene.</summary>
        public static void ResetForTests()
        {
            LocalOverrides.Clear();
            ServerAdvertised.Clear();
        }

        /// <summary>A flag name is cf.* — letters, digits, '.', '_' or '-',
        /// at most 64 chars. Anything else is not a flag and is ignored.</summary>
        public static bool IsFlagName(string name)
        {
            if (string.IsNullOrEmpty(name) || name.Length > 64) return false;
            if (!name.StartsWith("cf.", StringComparison.Ordinal)) return false;
            for (int k = 0; k < name.Length; k++)
            {
                char c = name[k];
                bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                          (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-';
                if (!ok) return false;
            }
            return true;
        }

        static bool MatchAt(string text, int at, string literal)
        {
            if (at < 0 || at + literal.Length > text.Length) return false;
            return string.CompareOrdinal(text, at, literal, 0, literal.Length) == 0;
        }
    }
}
