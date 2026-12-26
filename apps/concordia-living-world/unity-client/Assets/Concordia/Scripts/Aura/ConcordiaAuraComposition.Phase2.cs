using System;
using System.Collections.Generic;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// Concordia integration Phase 2 (B8 hub/world + B9 economy/housing/
    /// lens portals): descriptors for all 31 Phase-2 Aura classes (28 wire
    /// + 3 library-by-design). Every Probe actually invokes class
    /// behaviour with safe probe inputs (static method call or const/
    /// property read) — typeof-only descriptors do not count. Probes run
    /// only from ConcordiaAuraComposition.OnHello when the descriptor
    /// flag is on; library descriptors are listed, never probed as
    /// gameplay. Economy probes are predicates/labels only: no probe
    /// trades, spends, or moves Concord Coin (money off, CC record-only;
    /// Sparks settlement is server-side). Licence probes pin the refused
    /// side (blocked_pending never placeable/tradeable). WoundStates
    /// probe uses safest inputs (full hp, hub zone, gore off) so a probe
    /// can never present gore. Flag per descriptor verified against
    /// ConcordiaFlags constants + server hello flags.
    /// Vendor/Storefront panels keep their Phase-1 descriptors (Enabled
    /// gate) and EnsurePanels wiring — not duplicated here. Their route
    /// wiring (VendorPanel GET /api/npc-shop/catalog + Sparks buy route;
    /// StorefrontPanel creative-marketplace routes, record-only status)
    /// is pinned structurally in integration-phase2.test.mjs, and
    /// RefreshPanelsOnHello below is their flag-gated refresh trigger.
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        /// <summary>Flag-gated vendor/storefront refresh, called from
        /// OnHello after the server-advertised flags are applied (hello
        /// arrives post-auth, so this never fires a pre-auth request).
        /// EnsurePanels first covers flags that only turned on at hello
        /// (HUD Awake ran while defaults were still off). Each panel's
        /// Refresh re-checks its own flag and reports an honest status
        /// on failure; storefront browse is all-creators (null) until a
        /// UI picks a creator, and its status stays record-only while
        /// money is off. No panel exists and nothing is fetched while
        /// both flags are off.</summary>
        static partial void RefreshPanelsOnHello()
        {
            var vendors = ConcordiaFlags.On(ConcordiaFlags.EconVendors);
            var stores = ConcordiaFlags.On(ConcordiaFlags.EconStores);
            if (!vendors && !stores) return;
            var hud = UnityEngine.Object.FindObjectOfType<ConcordiaHUD>();
            if (hud != null) EnsurePanels(hud.gameObject);
            if (vendors)
            {
                var panel = UnityEngine.Object.FindObjectOfType<VendorPanel>();
                if (panel != null) _ = panel.Refresh();
            }
            if (stores)
            {
                var panel = UnityEngine.Object.FindObjectOfType<StorefrontPanel>();
                if (panel != null) _ = panel.Refresh(null);
            }
        }

        static partial void AddPhase2(List<Descriptor> systems)
        {
            // B8 hub / world
            systems.Add(D("CP-W04", ConcordiaFlags.HubAcademyObservatory, typeof(AcademyObservatory), () => AcademyObservatory.StatusFor("lens_portal", "research") + "|" + AcademyObservatory.AcademyBuildings + "|" + AcademyObservatory.ObservatoryBuildings, false)); // AcademyObservatory cf.hub.academyObservatory
            systems.Add(D("WF-W11", ConcordiaFlags.HubCrownRoads, typeof(CrownRoads), () => CrownRoads.TravelSecondsEstimate(100) + "|" + CrownRoads.SpeedTuningPending, false)); // CrownRoads cf.hub.crownRoads
            systems.Add(D("AN-09", ConcordiaFlags.AnimEmotes, typeof(Emotes), () => Emotes.MappedEmotes + "/" + Emotes.NamedGaps + "|" + Emotes.CooldownMsProposal + "|" + Emotes.CooldownTuningPending, false)); // Emotes cf.anim.emotes
            systems.Add(D("AR-12", ConcordiaFlags.AssetsFamilyResolver, typeof(FamilyResolver), () => FamilyResolver.Resolvable("tradeable") + "|" + FamilyResolver.Resolvable("blocked_pending") + "|" + FamilyResolver.CatalogRows, false)); // FamilyResolver cf.assets.familyResolver
            systems.Add(D("WF-12", ConcordiaFlags.HubGateTransition, typeof(GateTransition), () => GateTransition.SereAllowed(false) + "|" + GateTransition.StageFraction(2, 4) + "|" + GateTransition.CanonWorldCount + "|" + GateTransition.SereWorldId, false)); // GateTransition cf.hub.gateTransition
            systems.Add(D("PF-06", ConcordiaFlags.PerfHeapDownloadBudget, typeof(HeapDownloadBudget), () => HeapDownloadBudget.FitsDownload(0) + "|" + HeapDownloadBudget.HeapCapBytes + "|" + HeapDownloadBudget.HeapStatus, true)); // HeapDownloadBudget cf.perf.heapDownloadBudget
            systems.Add(D("CP-08", ConcordiaFlags.HubHubkitFamilies, typeof(HubKitFamilies), () => HubKitFamilies.StaysBlocked("blocked_pending") + "|" + HubKitFamilies.CatalogHubKitRows + "|" + HubKitFamilies.UnknownFamily, false)); // HubKitFamilies cf.hub.hubkitFamilies
            systems.Add(D("CP-W05", ConcordiaFlags.HubIndustrialDistricts, typeof(IndustrialDistricts), () => IndustrialDistricts.IndustrialBuildings + "|" + IndustrialDistricts.RiversideBuildings + "|" + IndustrialDistricts.LandingPads + "|" + IndustrialDistricts.CreativeDesignClass, false)); // IndustrialDistricts cf.hub.industrialDistricts
            systems.Add(D("CP-W03", ConcordiaFlags.HubMarketPlaza, typeof(MarketPlazaAnchors), () => MarketPlazaAnchors.FreeAnchors(0) + "|" + MarketPlazaAnchors.MarketAnchors + "|" + MarketPlazaAnchors.PlazaAnchors + "|" + MarketPlazaAnchors.MoneyMoved, false)); // MarketPlazaAnchors cf.hub.marketPlaza
            systems.Add(D("AN-02", ConcordiaFlags.AnimNpcBodies, typeof(NpcBodies), () => NpcBodies.CharacterRows + "|" + NpcBodies.LicenseClass + "|" + NpcBodies.RawBytesCommitted, false)); // NpcBodies cf.anim.npcBodies
            systems.Add(D("CP-06", ConcordiaFlags.HubOrganicPlacement, typeof(OrganicPlacement), () => OrganicPlacement.StemSeed("flora_hub_rose") + "|" + OrganicPlacement.CensusTotal + "|" + OrganicPlacement.CensusRuled, false)); // OrganicPlacement cf.hub.organicPlacement
            systems.Add(D("PF-P08", ConcordiaFlags.PerfRendererReduction, typeof(RendererReduction), () => RendererReduction.EstimatedAfter(10, 2) + "|" + RendererReduction.IsCandidate(1) + "|" + RendererReduction.Web2RendererCap, true)); // RendererReduction cf.perf.rendererReduction
            systems.Add(D("PF-P09", ConcordiaFlags.PerfSkinnedLod, typeof(SkinnedLod), () => SkinnedLod.TierFor(60, SkinnedLod.Web2L3M, SkinnedLod.Web2L2M) + "|" + SkinnedLod.Web2MaxSkinned, false)); // SkinnedLod cf.perf.skinnedLod
            systems.Add(D("PF-05", ConcordiaFlags.PerfThreadsSpike, typeof(ThreadsSpike), () => ThreadsSpike.ModeFor(false, false) + "|" + ThreadsSpike.WiredIntoServer + "|" + ThreadsSpike.Coop, true)); // ThreadsSpike cf.perf.threadsSpike
            systems.Add(D("PF-04", ConcordiaFlags.PerfWebgpuSpike, typeof(WebgpuSpike), () => WebgpuSpike.ProfileFor(false) + "|" + WebgpuSpike.FallbackProfile + "|" + WebgpuSpike.PerfStatus, false)); // WebgpuSpike cf.perf.webgpuSpike
            systems.Add(D("AU-W31", ConcordiaFlags.HubWorldMap, typeof(WorldMap), () => WorldMap.ProjectU(0, -100, 100) + "|" + WorldMap.BearingDeg(0, 5) + "|" + WorldMap.LayoutPositions, false)); // WorldMap cf.hub.worldMap
            // B9 economy / housing / lens portals
            systems.Add(D("SY-G17", ConcordiaFlags.HudCaravanTrade, typeof(CaravanTradeHud), () => CaravanTradeHud.StateFor(0.5) + "|" + CaravanTradeHud.TradeCurrency, false)); // CaravanTradeHud cf.hud.caravanTrade
            systems.Add(D("CI-05", ConcordiaFlags.EconomyDtuWorldObjects, typeof(DtuWorldObjects), () => DtuWorldObjects.LicencePlaceable("tradeable", false) + "|" + DtuWorldObjects.LicencePlaceable("blocked_pending", false) + "|" + DtuWorldObjects.LicencePlaceable("in_game_only", true), false)); // DtuWorldObjects cf.economy.dtuWorldObjects
            systems.Add(D("CI-G16", ConcordiaFlags.EconomyDualWalletHud, typeof(DualWalletHud), () => DualWalletHud.SpendAllowed("sparks") + "|" + DualWalletHud.SpendAllowed("concord_coin") + "|" + DualWalletHud.ConcordCoinSpendableInWorld, false)); // DualWalletHud cf.economy.dualWalletHud
            systems.Add(D("CI-06", ConcordiaFlags.EconomyEvoAssetProvenance, typeof(EvoAssetProvenance), () => EvoAssetProvenance.KnownKind("craft") + "|" + EvoAssetProvenance.Tradeable("blocked_pending") + "|" + EvoAssetProvenance.Minted, false)); // EvoAssetProvenance cf.economy.evoAssetProvenance
            systems.Add(D("CI-11", ConcordiaFlags.EconomyLensDistricts, typeof(LensDistricts), () => LensDistricts.TransitionAllowed(true, 5, 5) + "|" + LensDistricts.TransitionAllowed(false, 99, 0), false)); // LensDistricts cf.economy.lensDistricts
            systems.Add(D("SY-02", ConcordiaFlags.PlayProgressionPresentation, typeof(ProgressionPresentation), () => ProgressionPresentation.LevelUp(2, 3, "server") + "|" + ProgressionPresentation.LevelUp(2, 99, "client"), false)); // ProgressionPresentation cf.play.progressionPresentation
            systems.Add(D("AU-P14", ConcordiaFlags.AudioReducedMotionAudit, typeof(ReducedMotionAudit), () => ReducedMotionAudit.Gate(true, "anim", "static") + "|" + ReducedMotionAudit.Guarded("reducedMotion ? 0 : 1"), false)); // ReducedMotionAudit cf.audio.reducedMotionAudit
            systems.Add(D("AD-A26", ConcordiaFlags.StandingEffects, typeof(ReputationEffects), () => ReputationEffects.PriceModifier("neutral") + "|" + ReputationEffects.PriceModifier("hated"), false)); // ReputationEffects cf.standing.effects
            systems.Add(D("CI-15", ConcordiaFlags.EconomyServicesSparks, typeof(ServicesSparks), () => ServicesSparks.RewardIsSparks("quest_reward") + "|" + ServicesSparks.CcTerritory("creator_storefront"), false)); // ServicesSparks cf.economy.servicesSparks
            systems.Add(D("CI-07", ConcordiaFlags.EconomySpellbookDtu, typeof(SpellbookDtu), () => SpellbookDtu.CanUse("a", "a", true) + "|" + SpellbookDtu.CanUse("a", "b", true) + "|" + SpellbookDtu.SellMoneyMoved, false)); // SpellbookDtu cf.economy.spellbookDtu
            systems.Add(D("AU-P12", ConcordiaFlags.AudioSubtitles, typeof(SubtitlesTextScale), () => SubtitlesTextScale.ClampTextScale(3) + "|" + SubtitlesTextScale.DurationMs(500) + "|" + SubtitlesTextScale.TextScaleMax, false)); // SubtitlesTextScale cf.audio.subtitles
            systems.Add(D("AU-P05", ConcordiaFlags.AudioUiSounds, typeof(UiSounds), () => UiSounds.KnownCue("ui:click") + "|" + UiSounds.Gain(false, false, 1, 1) + "|" + UiSounds.MissingNote, false)); // UiSounds cf.audio.uiSounds
            systems.Add(D("CI-G15", ConcordiaFlags.EconomyWorldMarketScreen, typeof(WorldMarketScreen), () => WorldMarketScreen.CurrencyLabel + "|" + WorldMarketScreen.Affordable(null, 10), false)); // WorldMarketScreen cf.economy.worldMarketScreen
            systems.Add(D("CI-02", ConcordiaFlags.EconomyWorldMarketSparks, typeof(WorldMarketSparks), () => WorldMarketSparks.CanTrade(true, true, "sparks") + "|" + WorldMarketSparks.CcRefused("concord_coin") + "|" + WorldMarketSparks.Currency, false)); // WorldMarketSparks cf.economy.worldMarketSparks
            systems.Add(D("MA-03", ConcordiaFlags.MatureWoundStates, typeof(WoundStates), () => WoundStates.StateFor(100, 100) + "|" + WoundStates.GoreAllowed("concordia-hub", false, false, "off") + "|" + WoundStates.CriticalBelow, false)); // WoundStates cf.mature.woundStates
        }
    }
}
