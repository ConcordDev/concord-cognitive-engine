using System;
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// Concordia integration Phase 3 (B10 adventure + B11/B12 lands,
    /// boss, mounts + B13 lands/main-arc-adjacent + B14 chains, guild,
    /// stream, minigames, vehicles, WorldLaw): descriptors for all 70
    /// Phase-3 Aura classes (65 wire + 5 library-by-design). Every Probe
    /// actually invokes class behaviour with safe probe inputs (static
    /// method call where the mirror has one, const reads where it is
    /// const-only) — typeof-only descriptors do not count. Probes run
    /// only from ConcordiaAuraComposition.OnHello when the descriptor
    /// flag is on; library descriptors are listed, never probed as
    /// gameplay. Safest sides pinned: CreatureGore NoBlood (gore off),
    /// attend/stealth server-known false (refusal side), Meshy/HLOD/
    /// room-props blocked_pending licence side, black-market/exchange/
    /// guild/jobs CcMoved/MoneyMoved 0 record-only, ambient beds 0 in
    /// tree, mounts confirmed 0 / speed not invented, WorldLaw Q12a
    /// undecided + mechanics inactive by default, music Q20 downloads
    /// 0 (library), rating unclaimed + gore default off (library).
    /// Flag per descriptor verified against ConcordiaFlags constants +
    /// server hello flags (all default OFF). No descriptor duplicates a
    /// Phase-1/Phase-2 class. Server behaviour for these systems lives
    /// in server/lib/concordia-integration-phase3.js via the
    /// concordia:system consumer; these mirrors are the client
    /// composition surface (hello + HUD debug line). Compile/EditMode
    /// proof-blocked-runner/editor.
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        static partial void AddPhase3(List<Descriptor> systems)
        {
            // B10 adventure
            systems.Add(D("AD-A24", ConcordiaFlags.WorldAmbientDensity, typeof(AmbientDensity), () => AmbientDensity.Animated(10, 30), false)); // AmbientDensity cf.world.ambientDensity
            systems.Add(D("AD-A12", ConcordiaFlags.QuestAttendEvent, typeof(AttendEventObjective), () => AttendEventObjective.Attends(false, true), false)); // AttendEventObjective cf.quest.attendEvent
            systems.Add(D("SY-C26", ConcordiaFlags.PlayBestiaryRuinsHub, typeof(BestiaryRuinsHub), () => BestiaryRuinsHub.ShowsName(false), false)); // BestiaryRuinsHub cf.play.bestiaryRuinsHub
            systems.Add(D("SY-C27", ConcordiaFlags.PlayBestiarySunderingTunya, typeof(BestiarySunderingTunya), () => BestiarySunderingTunya.HonestEmpty(0), false)); // BestiarySunderingTunya cf.play.bestiarySunderingTunya
            systems.Add(D("AD-A10", ConcordiaFlags.QuestBranchClue, typeof(BranchClueObjective), () => BranchClueObjective.Decide("be_kind", "be_sharp"), false)); // BranchClueObjective cf.quest.branchClue
            systems.Add(D("AU-04", ConcordiaFlags.PlayCharacterCreator, typeof(CharacterCreatorModel), () => CharacterCreatorModel.ClampSlider(2, 0, 1) + "|" + CharacterCreatorModel.HairKnown(0, 6), false)); // CharacterCreatorModel cf.play.characterCreator
            systems.Add(D("AD-A11", ConcordiaFlags.QuestCraftObjectives, typeof(CraftObjectives), () => CraftObjectives.Cap(2, 5, 3), false)); // CraftObjectives cf.quest.craftObjectives
            systems.Add(D("MA-07", ConcordiaFlags.MatureCreatureGore, typeof(CreatureGore), () => CreatureGore.NoBlood("undead"), false)); // CreatureGore cf.mature.creatureGore
            systems.Add(D("AN-F20", ConcordiaFlags.AnimCreatureLocomotion, typeof(CreatureLocomotion), () => CreatureLocomotion.Family("quadruped"), false)); // CreatureLocomotion cf.anim.creatureLocomotion
            systems.Add(D("AN-06", ConcordiaFlags.AnimCreatureRigAudit, typeof(CreatureRigAudit), () => CreatureRigAudit.Retarget("quadruped", "biped"), true)); // CreatureRigAudit cf.anim.creatureRigAudit
            systems.Add(D("CP-05", ConcordiaFlags.ContentCreaturesCompile, typeof(CreaturesCompile), () => CreaturesCompile.SortKey("tunya", "probe"), false)); // CreaturesCompile cf.content.creaturesCompile
            systems.Add(D("AD-A22", ConcordiaFlags.QuestDialogueTrees, typeof(DialogueTrees), () => DialogueTrees.Valid(0, 0, 0) + "|" + DialogueTrees.Valid(1, 0, 0), false)); // DialogueTrees cf.quest.dialogueTrees
            systems.Add(D("CP-09", ConcordiaFlags.ContentHeroArchetypes, typeof(HeroArchetypes), () => HeroArchetypes.IsUndead("Skeleton") + "|" + HeroArchetypes.IsUndead("Demon"), false)); // HeroArchetypes cf.content.heroArchetypes
            systems.Add(D("AD-A16", ConcordiaFlags.QuestHubStories, typeof(HubStories), () => HubStories.Attribution(false, false), false)); // HubStories cf.quest.hubStories
            systems.Add(D("CP-INT-01", ConcordiaFlags.ContentInteriorGrammar, typeof(InteriorGrammar), () => InteriorGrammar.Overlaps(0, 0, 2, 2, 5, 5, 2, 2), false)); // InteriorGrammar cf.content.interiorGrammar
            systems.Add(D("AD-02", ConcordiaFlags.WorldLivingLoop, typeof(LivingLoop), () => LivingLoop.Status(true, false, 1, 4) + "|" + LivingLoop.Status(false, false, 0, 4), false)); // LivingLoop cf.world.livingLoop
            systems.Add(D("CP-07", ConcordiaFlags.ContentMeshyPlacement, typeof(MeshyPlacement), () => MeshyPlacement.Placeable("blocked_pending") + "|" + MeshyPlacement.FilesFor(33), false)); // MeshyPlacement cf.content.meshyPlacement
            systems.Add(D("AD-A23", ConcordiaFlags.WorldNpcSchedules, typeof(NpcSchedules), () => NpcSchedules.BlockForPhase(0.5), false)); // NpcSchedules cf.world.npcSchedules
            systems.Add(D("AD-A08", ConcordiaFlags.QuestStealthTraverse, typeof(StealthObjective), () => StealthObjective.Passes(false, false), false)); // StealthObjective cf.quest.stealthTraverse
            systems.Add(D("AD-A09", ConcordiaFlags.QuestTimeWindow, typeof(TimeWindowObjective), () => TimeWindowObjective.PhaseIn(0.5, 0.25, 0.75), false)); // TimeWindowObjective cf.quest.timeWindow
            // B11 lands/world
            systems.Add(D("SY-C31", ConcordiaFlags.HudBossPresenter, typeof(BossPresenter), () => BossPresenter.PhaseIndex(0.5, new[] { 0.66, 0.33 }) + "|" + BossPresenter.NoBossReason, false)); // BossPresenter cf.hud.bossPresenter
            systems.Add(D("CP-W21", ConcordiaFlags.ContentCapitalInteriors, typeof(CapitalInteriors), () => CapitalInteriors.Part1Size + "|" + CapitalInteriors.AnchorRoomTrade + "|" + CapitalInteriors.Placement, false)); // CapitalInteriors cf.content.capitalInteriors
            systems.Add(D("CP-04", ConcordiaFlags.ContentGrokQuestImport, typeof(GrokQuestImport), () => GrokQuestImport.IsAuthoredObjectiveType("talk_to") + "|" + GrokQuestImport.Cp03, false)); // GrokQuestImport cf.content.grokQuestImport
            systems.Add(D("WF-06", ConcordiaFlags.WorldHlodImpostor, typeof(HlodImpostor), () => HlodImpostor.IsImpostorFamily("freepacks/nature") + "|" + HlodImpostor.BlockedLicence + "|" + HlodImpostor.Bake, false)); // HlodImpostor cf.world.hlodImpostor
            systems.Add(D("WF-08", ConcordiaFlags.WorldNavTiles, typeof(NavTiles), () => NavTiles.TileSizeM + "|" + NavTiles.Baked + "|" + NavTiles.Bake, false)); // NavTiles cf.world.navTiles
            systems.Add(D("WF-W24", ConcordiaFlags.WorldRegionalRoads, typeof(RegionalRoads), () => RegionalRoads.EdgeSource + "|" + RegionalRoads.TravelBasis + "|" + RegionalRoads.Placement, false)); // RegionalRoads cf.world.regionalRoads
            systems.Add(D("CP-INT-02", ConcordiaFlags.ContentRoomProps, typeof(RoomProps), () => RoomProps.Rule + "|" + RoomProps.BlockedLicence + "|" + RoomProps.Claim, false)); // RoomProps cf.content.roomProps
            systems.Add(D("CP-W12", ConcordiaFlags.ContentRuinsSettlements, typeof(RuinsSettlements), () => RuinsSettlements.ServiceForAnchorKind("trade_zone") + "|" + RuinsSettlements.ExpectedSettlements + "|" + RuinsSettlements.Land, false)); // RuinsSettlements cf.content.ruinsSettlements
            systems.Add(D("WF-07", ConcordiaFlags.WorldScatterInstancing, typeof(ScatterInstancing), () => ScatterInstancing.StrideFloats + "|" + ScatterInstancing.StrideBytes + "|" + ScatterInstancing.Render, false)); // ScatterInstancing cf.world.scatterInstancing
            systems.Add(D("WF-W23", ConcordiaFlags.WorldStreetGrid, typeof(StreetGrid), () => StreetGrid.DefaultSpacingUnits + "|" + StreetGrid.Units + "|" + StreetGrid.Placement, false)); // StreetGrid cf.world.streetGrid
            systems.Add(D("CP-W13", ConcordiaFlags.ContentSunderingSettlements, typeof(SunderingSettlements), () => SunderingSettlements.LandFolder + "|" + SunderingSettlements.ExpectedSettlements + "|" + SunderingSettlements.SunderingKeyedFauna, false)); // SunderingSettlements cf.content.sunderingSettlements
            systems.Add(D("WF-11", ConcordiaFlags.WorldWaterCoasts, typeof(WaterCoasts), () => WaterCoasts.InSwimVolume(0, 5, 0, -10, 10, -10, 10, 10, 5) + "|" + WaterCoasts.WaterLevelBasis, false)); // WaterCoasts cf.world.waterCoasts
            systems.Add(D("CP-W26", ConcordiaFlags.ContentWildernessPois, typeof(WildernessPois), () => WildernessPois.IsRedacted(false) + "|" + WildernessPois.Gap + "|" + WildernessPois.BlockedLicence, false)); // WildernessPois cf.content.wildernessPois
            // B12 lands/boss/mounts
            systems.Add(D("SY-C28", ConcordiaFlags.PlayBestiaryCrimeGrid, typeof(BestiaryCrimeGrid), () => BestiaryCrimeGrid.CrimeWorld + "|" + BestiaryCrimeGrid.GridWorld, false)); // BestiaryCrimeGrid cf.play.bestiaryCrimeGrid
            systems.Add(D("SY-C29", ConcordiaFlags.PlayBestiaryDawnFrontier, typeof(BestiaryDawnFrontier), () => BestiaryDawnFrontier.DawnWorld + "|" + BestiaryDawnFrontier.FrontierWorld, false)); // BestiaryDawnFrontier cf.play.bestiaryDawnFrontier
            systems.Add(D("CP-W15", ConcordiaFlags.ContentCrimeSettlements, typeof(CrimeSettlements), () => CrimeSettlements.Land + "|" + CrimeSettlements.ExpectedSettlements, false)); // CrimeSettlements cf.content.crimeSettlements
            systems.Add(D("CP-W16", ConcordiaFlags.ContentGridSettlements, typeof(GridSettlements), () => GridSettlements.Land + "|" + GridSettlements.ExpectedSettlements, false)); // GridSettlements cf.content.gridSettlements
            systems.Add(D("SY-W34", ConcordiaFlags.WorldHitchedWagon, typeof(HitchedWagon), () => HitchedWagon.Unhitched + "|" + HitchedWagon.Hitched, false)); // HitchedWagon cf.world.hitchedWagon
            systems.Add(D("SY-C32", ConcordiaFlags.CombatHollowWarden, typeof(HollowWarden), () => HollowWarden.EncounterId + "|" + HollowWarden.PhaseGuarded + "|" + HollowWarden.PhaseSundered + "|" + HollowWarden.PhaseDesperate, false)); // HollowWarden cf.combat.hollowWarden
            systems.Add(D("AD-A30", ConcordiaFlags.PlayHordeExtraction, typeof(HordeExtraction), () => HordeExtraction.Active + "|" + HordeExtraction.Extracted + "|" + HordeExtraction.FailedTimeout, false)); // HordeExtraction cf.play.hordeExtraction
            systems.Add(D("SY-W33", ConcordiaFlags.WorldPackHorse, typeof(PackHorse), () => PackHorse.Idle + "|" + PackHorse.Led + "|" + PackHorse.Following, false)); // PackHorse cf.world.packHorse
            systems.Add(D("AR-14", ConcordiaFlags.AssetsPrimReplacement, typeof(PrimReplacement), () => PrimReplacement.Placement, true)); // PrimReplacement cf.assets.primReplacement
            systems.Add(D("CP-W14", ConcordiaFlags.ContentTunyaSettlements, typeof(TunyaSettlements), () => TunyaSettlements.Land + "|" + TunyaSettlements.ExpectedSettlements, false)); // TunyaSettlements cf.content.tunyaSettlements
            // B13 lands/main-arc-adjacent
            systems.Add(D("SY-C30", ConcordiaFlags.PlayBestiaryCrucibleSere, typeof(BestiaryCrucibleSere), () => BestiaryCrucibleSere.CrucibleWorld + "|" + BestiaryCrucibleSere.SereWorld, false)); // BestiaryCrucibleSere cf.play.bestiaryCrucibleSere
            systems.Add(D("CP-W22", ConcordiaFlags.ContentCapitalInteriorsPart2, typeof(CapitalInteriorsPart2), () => CapitalInteriorsPart2.Part2Capitals + "|" + CapitalInteriorsPart2.InnName, false)); // CapitalInteriorsPart2 cf.content.capitalInteriorsPart2
            systems.Add(D("CP-W19", ConcordiaFlags.ContentCrucibleSettlements, typeof(CrucibleSettlements), () => CrucibleSettlements.Land + "|" + CrucibleSettlements.ExpectedSettlements, false)); // CrucibleSettlements cf.content.crucibleSettlements
            systems.Add(D("CP-W18", ConcordiaFlags.ContentDawnSettlements, typeof(DawnSettlements), () => DawnSettlements.Land + "|" + DawnSettlements.ExpectedSettlements, false)); // DawnSettlements cf.content.dawnSettlements
            systems.Add(D("AD-A28", ConcordiaFlags.PlayFactionWarsVisible, typeof(FactionWarsVisible), () => FactionWarsVisible.WarRelationship, false)); // FactionWarsVisible cf.play.factionWarsVisible
            systems.Add(D("CP-W17", ConcordiaFlags.ContentFrontierSettlements, typeof(FrontierSettlements), () => FrontierSettlements.Land + "|" + FrontierSettlements.ExpectedSettlements, false)); // FrontierSettlements cf.content.frontierSettlements
            systems.Add(D("AD-06", ConcordiaFlags.QuestMainArc, typeof(MainArc), () => MainArc.HubArcQuests + "|" + MainArc.SereArcQuests, false)); // MainArc cf.quest.mainArc
            systems.Add(D("WF-W25", ConcordiaFlags.WorldRegionalRoadsB, typeof(RegionalRoadsB), () => RegionalRoadsB.LandsCovered, false)); // RegionalRoadsB cf.world.regionalRoadsB
            systems.Add(D("CP-W20", ConcordiaFlags.ContentSereSettlements, typeof(SereSettlements), () => SereSettlements.Land + "|" + SereSettlements.ExpectedSettlements, false)); // SereSettlements cf.content.sereSettlements
            systems.Add(D("SY-C33", ConcordiaFlags.CombatTideColossus, typeof(TideColossus), () => TideColossus.BaseHp + "|" + TideColossus.HomeLand, false)); // TideColossus cf.combat.tideColossus
            systems.Add(D("CP-W27", ConcordiaFlags.ContentWildernessPoisB, typeof(WildernessPoisB), () => WildernessPoisB.LandsCovered, false)); // WildernessPoisB cf.content.wildernessPoisB
            systems.Add(D("SY-C34", ConcordiaFlags.PlayWorldBossSpawns, typeof(WorldBossSpawns), () => WorldBossSpawns.RegistryBosses, false)); // WorldBossSpawns cf.play.worldBossSpawns
            // B14 chains/guild/stream/minigames/vehicles/WorldLaw
            systems.Add(D("AU-P06", ConcordiaFlags.AudioAmbientPerLand, typeof(AmbientAudioPerLand), () => AmbientAudioPerLand.AmbientBedsInTree + "|" + AmbientAudioPerLand.BedInvented, false)); // AmbientAudioPerLand cf.audio.ambientPerLand
            systems.Add(D("CI-14", ConcordiaFlags.EconomyBlackMarketCrime, typeof(BlackMarketCrime), () => BlackMarketCrime.CcMoved + "|" + BlackMarketCrime.LicenceGateEnforced, false)); // BlackMarketCrime cf.economy.blackMarketCrime
            systems.Add(D("CI-16", ConcordiaFlags.EconomyConcordExchange, typeof(ConcordExchange), () => ConcordExchange.MoneyMoved + "|" + ConcordExchange.RecordOnly, false)); // ConcordExchange cf.economy.concordExchange
            systems.Add(D("SY-W35", ConcordiaFlags.VehicleGroundVehicles, typeof(GroundVehicles), () => GroundVehicles.MaxPosDeltaM + "|" + GroundVehicles.FareChargedCc, false)); // GroundVehicles cf.vehicle.groundVehicles
            systems.Add(D("CI-10", ConcordiaFlags.CityGuildHalls, typeof(GuildHalls), () => GuildHalls.RentCc + "|" + GuildHalls.MoneyOff, false)); // GuildHalls cf.city.guildHalls
            systems.Add(D("SY-07", ConcordiaFlags.WorldJobsOccupations, typeof(JobsOccupations), () => JobsOccupations.JobTypes + "|" + JobsOccupations.CcMoved, false)); // JobsOccupations cf.world.jobsOccupations
            systems.Add(D("AD-A18", ConcordiaFlags.QuestCrimeGridChains, typeof(LandChainsCrimeGrid), () => LandChainsCrimeGrid.CrimeQuests + "|" + LandChainsCrimeGrid.GridQuests + "|" + LandChainsCrimeGrid.GrokFound, false)); // LandChainsCrimeGrid cf.quest.crimeGridChains
            systems.Add(D("AD-A20", ConcordiaFlags.QuestCrucibleTunyaSereChains, typeof(LandChainsCrucibleTunyaSere), () => LandChainsCrucibleTunyaSere.CrucibleQuests + "|" + LandChainsCrucibleTunyaSere.TunyaQuests + "|" + LandChainsCrucibleTunyaSere.SereQuests + "|" + LandChainsCrucibleTunyaSere.HubSereBridgeAuthored, false)); // LandChainsCrucibleTunyaSere cf.quest.crucibleTunyaSereChains
            systems.Add(D("AD-A17", ConcordiaFlags.QuestFrontierRuinsChains, typeof(LandChainsFrontierRuins), () => LandChainsFrontierRuins.FrontierQuests + "|" + LandChainsFrontierRuins.RuinsQuests + "|" + LandChainsFrontierRuins.ChainsPerLand + "|" + LandChainsFrontierRuins.GrokFound, false)); // LandChainsFrontierRuins cf.quest.frontierRuinsChains
            systems.Add(D("AD-A19", ConcordiaFlags.QuestSunderingDawnChains, typeof(LandChainsSunderingDawn), () => LandChainsSunderingDawn.SunderingQuests + "|" + LandChainsSunderingDawn.DawnQuests + "|" + LandChainsSunderingDawn.GrokFound, false)); // LandChainsSunderingDawn cf.quest.sunderingDawnChains
            systems.Add(D("WF-13", ConcordiaFlags.WorldLegacyRingRetirement, typeof(LegacyRingRetirement), () => LegacyRingRetirement.Deletions + "|" + LegacyRingRetirement.FlagOffLeavesLegacyUntouched, true)); // LegacyRingRetirement cf.world.legacyRingRetirement
            systems.Add(D("SY-05", ConcordiaFlags.VehicleMountsPerLand, typeof(MountsPerLand), () => MountsPerLand.ConfirmedMounts + "|" + MountsPerLand.SpeedInvented, false)); // MountsPerLand cf.vehicle.mountsPerLand
            systems.Add(D("AU-01", ConcordiaFlags.AudioMusicSourcing, typeof(MusicSourcing), () => MusicSourcing.Q20Decided + "|" + MusicSourcing.Downloads + "|" + MusicSourcing.FakeScore, true)); // MusicSourcing cf.audio.musicSourcing
            systems.Add(D("MA-09", ConcordiaFlags.MatureRatingSelfAssessment, typeof(RatingSelfAssessment), () => RatingSelfAssessment.RatingClaimed + "|" + RatingSelfAssessment.GoreDefaultOff, true)); // RatingSelfAssessment cf.mature.ratingSelfAssessment
            systems.Add(D("SY-08", ConcordiaFlags.WorldWorldLawMechanics, typeof(WorldLawMechanics), () => WorldLawMechanics.Q12aDecided + "|" + WorldLawMechanics.MechanicsActiveByDefault, false)); // WorldLawMechanics cf.world.worldLawMechanics
        }
    }
}
