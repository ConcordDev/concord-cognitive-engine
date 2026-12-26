using System;
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// Concordia integration Phase 1 (B4-B7): descriptors for all 62
    /// Phase-1 Aura classes (60 wire + 2 library-by-design). Every Probe
    /// actually invokes class behaviour with safe probe inputs (static
    /// method call, const/property read, or instance construct + call) —
    /// typeof-only descriptors do not count. Probes run only from
    /// ConcordiaAuraComposition.OnHello when the descriptor flag is on;
    /// library descriptors are listed, never probed as gameplay.
    /// Vendor/Storefront panel behaviour is Phase 2: their descriptors
    /// here only read the Enabled gate; panel wiring stays EnsurePanels.
    /// Mature probes use safest inputs (gore off / hub suppression), so a
    /// probe can never present gore. Flag per descriptor verified against
    /// ConcordiaFlags constants (Ragdoll = MatureRagdolls, not Mature).
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        static Descriptor D(string ticket, string flag, Type type,
            Func<object> probe, bool library)
        {
            return new Descriptor
            {
                Ticket = ticket,
                Flag = flag,
                SystemType = type,
                Probe = probe,
                Consumer = library
                    ? "library-by-design: listed disabled, no gameplay claim"
                    : "ConcordiaAuraComposition.OnHello probe (hello + HUD debug line)",
                Library = library,
            };
        }

        static partial void AddPhase1(List<Descriptor> systems)
        {
            systems.Add(D("CI-04", ConcordiaFlags.EconStores, typeof(StorefrontPanel), () => StorefrontPanel.Enabled, false)); // StorefrontPanel cf.econ.stores
            systems.Add(D("CI-03", ConcordiaFlags.EconVendors, typeof(VendorPanel), () => VendorPanel.Enabled, false)); // VendorPanel cf.econ.vendors
            systems.Add(D("AN-F09", ConcordiaFlags.AnimCombat, typeof(ActionClipSync), () => ActionClipSync.Solve(100, 100, 400f, 0.5f).Speed, false)); // ActionClipSync cf.anim.combat
            systems.Add(D("AR-W28", ConcordiaFlags.WorldDayNight, typeof(DayNightClock), () => DayNightClock.Compute(0L, 0.0, 0.0).Phase.ToString(), false)); // DayNightClock cf.world.dayNight
            systems.Add(D("AN-F16", ConcordiaFlags.AnimCombat, typeof(DeathPresentation), () => DeathPresentation.ClipFor(true, 0f, "Standing"), false)); // DeathPresentation cf.anim.combat
            systems.Add(D("AN-F13", ConcordiaFlags.AnimCombat, typeof(GuardParryPresentation), () => GuardParryPresentation.ClipFor("Guarding", "Blocked", true), false)); // GuardParryPresentation cf.anim.combat
            systems.Add(D("AN-F11", ConcordiaFlags.AnimCombat, typeof(HeavyAttackPresentation), () => HeavyAttackPresentation.ClipFor("Sword", true) + "" + HeavyAttackPresentation.DurationScale(true), false)); // HeavyAttackPresentation cf.anim.combat
            systems.Add(D("PF-P10", ConcordiaFlags.PerfProbe, typeof(LightBudget), () => LightBudget.SerializedVerdict(4, 8).ToString(), false)); // LightBudget cf.perf.probe
            systems.Add(D("AN-F19", ConcordiaFlags.AnimNpcJobs, typeof(NpcJobClips), () => NpcJobClips.ClipFor("farmer", "work"), false)); // NpcJobClips cf.anim.npcJobs
            systems.Add(D("PF-P07", ConcordiaFlags.PerfProbe, typeof(PerfBudget), () => PerfBudget.Evaluate(10L, 20L, false).ToString(), false)); // PerfBudget cf.perf.probe
            systems.Add(D("AN-F15", ConcordiaFlags.AnimCombat, typeof(StaggerPresentation), () => StaggerPresentation.ClipFor("Flinch", 0f, "Standing", false), false)); // StaggerPresentation cf.anim.combat
            systems.Add(D("SY-C06", ConcordiaFlags.CombatStamina, typeof(StaminaModel), () => { var m = new StaminaModel(100f); m.Spend(StaminaModel.CostLightAttackProposal); return m.Value; }, false)); // StaminaModel cf.combat.stamina
            systems.Add(D("SY-C02", ConcordiaFlags.CombatOneHitPerSwing, typeof(SwingHitRegistry), () => { var r = new SwingHitRegistry(); r.BeginSwing("probe", 0L); return r.RegisterHit("probe", "target", 0L); }, false)); // SwingHitRegistry cf.combat.oneHitPerSwing
            systems.Add(D("SY-C01", ConcordiaFlags.CombatUnifiedTarget, typeof(UnifiedCombatTarget), () => UnifiedCombatTarget.Score(10f, 5f, false) + "" + (UnifiedCombatTarget.Rejection(false, true, true, false, 10f, 5f, true) ?? "eligible"), false)); // UnifiedCombatTarget cf.combat.unifiedTarget
            systems.Add(D("AN-08", ConcordiaFlags.AnimWeaponSets, typeof(WeaponClipSets), () => WeaponClipSets.ClipFor("magic", "cast_1h"), false)); // WeaponClipSets cf.anim.weaponSets
            systems.Add(D("AR-W29", ConcordiaFlags.WorldWeather, typeof(WeatherState), () => WeatherState.CanTransition(WeatherKind.Clear, WeatherKind.Overcast) + "" + WeatherState.SeasonFor(6, false).ToString(), false)); // WeatherState cf.world.weather
            systems.Add(D("SY-C13", ConcordiaFlags.CombatAimAssist, typeof(AimAssist), () => AimAssist.CorrectionDeg(6f, 10f, true, 1f), false)); // AimAssist cf.combat.aimAssist
            systems.Add(D("SY-C23", ConcordiaFlags.CombatAttackTokens, typeof(AttackTokens), () => AttackTokens.MaxConcurrentAttackersProposal + "" + AttackTokens.TokenTtlMsProposal, false)); // AttackTokens cf.combat.attackTokens
            systems.Add(D("SY-C07", ConcordiaFlags.CombatBlockArc, typeof(BlockArc), () => BlockArc.InsideArc(0f, 30f) + "" + BlockArc.AngleDeltaDeg(350f, 10f), false)); // BlockArc cf.combat.blockArc
            systems.Add(D("SY-C18", ConcordiaFlags.CombatCourtRefusal, typeof(CourtRefusal), () => CourtRefusal.Refused(true, false), false)); // CourtRefusal cf.combat.courtRefusal
            systems.Add(D("SY-C22", ConcordiaFlags.CombatArchetypes, typeof(EnemyArchetype), () => new EnemyArchetype { Archetype = "probe", Count = 1 }.TuningPending, false)); // EnemyArchetype cf.combat.archetypes
            systems.Add(D("SY-C14", ConcordiaFlags.HudEnemyHealthBars, typeof(EnemyHealthBar), () => EnemyHealthBar.Fraction(50f, 100f, false), false)); // EnemyHealthBar cf.hud.enemyHealthBars
            systems.Add(D("SY-C11", ConcordiaFlags.FeelHitstop, typeof(HitstopImpact), () => HitstopImpact.TargetHitstopMs("rocked", false) + "" + HitstopImpact.ShakeFactor(false, 1f), false)); // HitstopImpact cf.feel.hitstop
            systems.Add(D("SY-C20", ConcordiaFlags.CombatStableHostileIds, typeof(HostileId), () => HostileId.IsHostileId(HostileId.Prefix + "" + "probe"), false)); // HostileId cf.combat.stableHostileIds
            systems.Add(D("SY-C12", ConcordiaFlags.CombatLockOn, typeof(LockOn), () => LockOn.BreakReason(true, 10f, 0f, 0f) ?? "locked", false)); // LockOn cf.combat.lockOn
            systems.Add(D("MA-01", ConcordiaFlags.Mature, typeof(MatureSettings), () => MatureSettings.EffectiveGore("full", false, false), false)); // MatureSettings cf.mature
            systems.Add(D("SY-C08", ConcordiaFlags.CombatParry, typeof(ParryRiposte), () => ParryRiposte.Judge(9900f, 10000f), false)); // ParryRiposte cf.combat.parry
            systems.Add(D("SY-C09", ConcordiaFlags.CombatPerilCounters, typeof(PerilCounter), () => PerilCounter.RequiredCounter("thrust") + "" + PerilCounter.Negates("thrust", "dodge"), false)); // PerilCounter cf.combat.perilCounters
            systems.Add(D("SY-C16", ConcordiaFlags.HudPlayerVitals, typeof(PlayerVitals), () => PlayerVitals.HpState(50f, 100f) + "" + PlayerVitals.Fraction(50f, 100f), false)); // PlayerVitals cf.hud.playerVitals
            systems.Add(D("SY-C10", ConcordiaFlags.CombatPoise, typeof(PoiseModel), () => { var p = new PoiseModel(PoiseModel.BasePoise); return p.ApplyHit(1f, 0f) + "" + p.Accumulated; }, false)); // PoiseModel cf.combat.poise
            systems.Add(D("SY-C25", ConcordiaFlags.CombatProjectiles, typeof(ProjectileSim), () => ProjectileSim.SegmentPointDistance(0f,0f,0f, 10f,0f,0f, 5f,3f,0f) + "" + ProjectileSim.MaxRangeM, false)); // ProjectileSim cf.combat.projectiles
            systems.Add(D("MA-08", ConcordiaFlags.SocialReportBlockMute, typeof(SocialSafety), () => { var s = new SocialSafety(); s.Blocked.Add("probe"); return s.ChatVisible("probe") + "" + s.PresenceVisible("other"); }, false)); // SocialSafety cf.social.reportBlockMute
            systems.Add(D("SY-C05", ConcordiaFlags.CombatWeaponSwitch, typeof(WeaponSwitch), () => { var w = new WeaponSwitch("a"); w.Begin("b", 0f); return w.Tick(WeaponSwitch.SwitchMsProposal) + "" + w.EquippedId; }, false)); // WeaponSwitch cf.combat.weaponSwitch
            systems.Add(D("SY-G14", ConcordiaFlags.GearCooking, typeof(Cooking), () => Cooking.IsCooking("consumable", false) + "" + Cooking.ValidEffect("stamina_regen", 1.5, 300000.0), false)); // Cooking cf.gear.cooking
            systems.Add(D("SY-G10", ConcordiaFlags.GearCraftPath, typeof(CraftPath), () => CraftPath.PlanOk(true, true, new int[] { 2 }, new int[] { 2 }) + "" + CraftPath.ExecuteEndpoint, false)); // CraftPath cf.gear.craftPath
            systems.Add(D("AD-A13", ConcordiaFlags.QuestDefeat, typeof(Defeat), () => { var d = new Defeat(); d.Claim(); return d.Phase; }, false)); // Defeat cf.quest.defeat
            systems.Add(D("AD-A21", ConcordiaFlags.QuestDialogue, typeof(DialoguePanel), () => DialoguePanel.ChoiceKnown(new string[] { "a" }, "a") + "" + DialoguePanel.EmptyReason, false)); // DialoguePanel cf.quest.dialogue
            systems.Add(D("SY-G03", ConcordiaFlags.GearEquipmentSlots, typeof(EquipmentSlots), () => EquipmentSlots.ResolveSlot("chest") + "" + EquipmentSlots.HandAllowed("main_hand", "either", true), false)); // EquipmentSlots cf.gear.equipmentSlots
            systems.Add(D("SY-G13", ConcordiaFlags.GearGatheringNodes, typeof(GatheringNodes), () => GatheringNodes.ToolCompatible("axe", "tree") + "" + GatheringNodes.GatherRange, false)); // GatheringNodes cf.gear.gatheringNodes
            systems.Add(D("SY-G01", ConcordiaFlags.GearInventoryModel, typeof(InventoryModel), () => { var inv = new InventoryModel(); inv.Add("herb", 2, 50); return inv.Rows.Count + "" + InventoryModel.MaxSlots; }, false)); // InventoryModel cf.gear.inventoryModel
            systems.Add(D("SY-G06", ConcordiaFlags.GearInventorySync, typeof(InventorySync), () => new InventorySync("v1").Apply("d1", "v1", "v2"), false)); // InventorySync cf.gear.inventorySync
            systems.Add(D("SY-G04", ConcordiaFlags.GearTooltips, typeof(ItemTooltip), () => ItemTooltip.FormatAffix("Sharp", 5.0, null, "damage"), false)); // ItemTooltip cf.gear.tooltips
            systems.Add(D("AD-A04", ConcordiaFlags.QuestGiverMarkers, typeof(QuestGivers), () => QuestGivers.MarkerFor("npc-1", null), false)); // QuestGivers cf.quest.giverMarkers
            systems.Add(D("SY-G05", ConcordiaFlags.NetRestRetry, typeof(RestRetryPolicy), () => { int delay; var retry = RestRetryPolicy.ShouldRetry(false, 503L, "unreachable", 1, "GET", false, out delay); return retry + "" + delay; }, false)); // RestRetryPolicy cf.net.restRetry
            systems.Add(D("AN-F24", ConcordiaFlags.AnimValidationPass, typeof(AnimValidation), () => AnimValidation.Passes(10, 8, 2, 0), true)); // AnimValidation cf.anim.validationPass
            systems.Add(D("AU-P13", ConcordiaFlags.UiColorblindPalettes, typeof(ColorblindPalettes), () => ColorblindPalettes.ContrastRatio(0.5, 0.1) + "" + ColorblindPalettes.HostileOkabeIto, false)); // ColorblindPalettes cf.ui.colorblindPalettes
            systems.Add(D("AU-P04", ConcordiaFlags.AudioCombatMixer, typeof(CombatAudioMixer), () => CombatAudioMixer.AmbienceGain(1.0, 0.5, true, false), false)); // CombatAudioMixer cf.audio.combatMixer
            systems.Add(D("SY-01", ConcordiaFlags.CoreContentPacks, typeof(ContentPacks), () => ContentPacks.ValidManifest("gameplaycore/combat", 1, 3), false)); // ContentPacks cf.core.contentPacks
            systems.Add(D("MA-06", ConcordiaFlags.MatureCorpses, typeof(Corpses), () => Corpses.Presentation("hub", true, true, true, "full"), false)); // Corpses cf.mature.corpses
            systems.Add(D("MA-10", ConcordiaFlags.MatureCourtHubGoreGuard, typeof(CourtHubGoreGuard), () => CourtHubGoreGuard.Suppressed("court"), false)); // CourtHubGoreGuard cf.mature.courtHubGoreGuard
            systems.Add(D("CI-08", ConcordiaFlags.CreativeConkayBridge, typeof(CreativeBridge), () => CreativeBridge.LabelOk(CreativeBridge.CreativeLabel) + "" + CreativeBridge.LicenceGatePasses("creator-owned"), false)); // CreativeBridge cf.creative.conkayBridge
            systems.Add(D("SY-C17", ConcordiaFlags.MatureDeathRespawn, typeof(DeathRespawn), () => DeathRespawn.CanRespawn(false, false) + "" + DeathRespawn.SparksCharged + "" + DeathRespawn.CcCharged, false)); // DeathRespawn cf.mature.deathRespawn
            systems.Add(D("SY-G11", ConcordiaFlags.CreativeGunsmithingBench, typeof(GunsmithingBench), () => GunsmithingBench.PartUsable(1.0), false)); // GunsmithingBench cf.creative.gunsmithingBench
            systems.Add(D("AD-A06", ConcordiaFlags.QuestObserveObjective, typeof(ObserveObjective), () => ObserveObjective.WithinRadius(10.0) + "" + ObserveObjective.RadiusMProposal, false)); // ObserveObjective cf.quest.observeObjective
            systems.Add(D("AD-A32", ConcordiaFlags.PlayProgressionSlot, typeof(ProgressionSlot), () => ProgressionSlot.LevelFloat(ProgressionSlot.ExpForLevel(5.0)), false)); // ProgressionSlot cf.play.progressionSlot
            systems.Add(D("MA-05", ConcordiaFlags.MatureRagdolls, typeof(Ragdoll), () => Ragdoll.Allowed(true, true, true, "off"), false)); // Ragdoll cf.mature.ragdolls
            systems.Add(D("AD-A07", ConcordiaFlags.QuestRelicAnyOfTravel, typeof(RelicAnyOfTravel), () => RelicAnyOfTravel.TravelComplete("tunya", "tunya") + "" + RelicAnyOfTravel.RelicHeld(1, 1), false)); // RelicAnyOfTravel cf.quest.relicAnyOfTravel
            systems.Add(D("SY-C38", ConcordiaFlags.CombatSkillSheetCounts, typeof(SkillSheetCounts), () => SkillSheetCounts.DedupeKey("hit", "e1"), false)); // SkillSheetCounts cf.combat.skillSheetCounts
            systems.Add(D("SY-G12", ConcordiaFlags.CreativeSpellcraftingDesk, typeof(SpellcraftingDesk), () => SpellcraftingDesk.ComponentUsable(1.0), false)); // SpellcraftingDesk cf.creative.spellcraftingDesk
            systems.Add(D("SY-03", ConcordiaFlags.CoreTunyaSliceVerify, typeof(TunyaSliceVerify), () => TunyaSliceVerify.RecipeId + "" + TunyaSliceVerify.RuntimeProof, true)); // TunyaSliceVerify cf.core.tunyaSliceVerify
            systems.Add(D("SY-10", ConcordiaFlags.CombatUnifiedDefense, typeof(UnifiedDefense), () => UnifiedDefense.Resolver + "" + UnifiedDefense.RetiredEvaluatorAvailable, false)); // UnifiedDefense cf.combat.unifiedDefense
            systems.Add(D("AR-P02", ConcordiaFlags.CombatWeaponTrails, typeof(WeaponTrails), () => WeaponTrails.Alpha(0.0) + "" + WeaponTrails.Suppressed(true), false)); // WeaponTrails cf.combat.weaponTrails
        }
    }
}
