using System;
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// Concordia integration Phase 4 (B15 MMO + B16 companions/raids/
    /// dungeons/localization/accessibility): descriptors for all 20
    /// Phase-4 Aura classes (16 wire + 4 library-by-design). Every
    /// Probe actually invokes class behaviour with safe probe inputs
    /// (static method call where the mirror has one, const reads
    /// where it is const-only) — typeof-only descriptors do not
    /// count. Probes run only from ConcordiaAuraComposition.OnHello
    /// when the descriptor flag is on; library descriptors are
    /// listed, never probed as gameplay. Safest sides pinned:
    /// anti-cheat log-only (Enforces(true,false) false, nobody
    /// punished), chat profanity filter absent-named, party-dungeon
    /// CcMoved 0 + not locked out, party HUD missing hp null (never
    /// full), remote-combat ack never applies damage (P0-14),
    /// companions honest-empty + CP-03 missing-labelled, dungeon
    /// roster authored 2 / gap 33 named, localization source locale
    /// only + no fake locales, raid roster authored 2 + party size
    /// tuning-pending, raid loot record-only ccMoved 0, GATE-6
    /// GatePassed false (gate NOT claimed, library), load bots
    /// local TEST scope (library), two-client Unity leg
    /// proof-blocked-runner (library), cloud streaming Q17
    /// undecided + no prototype claimed (library). Flag per
    /// descriptor verified against ConcordiaFlags constants + server
    /// hello flags (all default OFF). No descriptor duplicates a
    /// Phase-1/2/3 class. Server behaviour for these systems lives
    /// in server/lib/concordia-integration-phase4.js via the
    /// concordia:system consumer (AOI/chat/movement/party-invite/
    /// presence/remote-combat server modules are substrates of the
    /// gateway/consumer paths, not Phase-4 server wire rows); these
    /// mirrors are the client composition surface (hello + HUD
    /// debug line). Compile/EditMode proof-blocked-runner/editor.
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        static partial void AddPhase4(List<Descriptor> systems)
        {
            // B15 MMO
            systems.Add(D("MU-02", ConcordiaFlags.NetAntiCheat, typeof(AntiCheatBasics), () => AntiCheatBasics.Enforces(true, false) + "|" + AntiCheatBasics.DefaultMode + "|" + AntiCheatBasics.MaxMovesPerSecond, false)); // AntiCheatBasics cf.net.antiCheat
            systems.Add(D("WF-09", ConcordiaFlags.NetAoiInterest, typeof(AoiInterest), () => AoiInterest.CellKey(0, 0) + "|" + AoiInterest.CellM, false)); // AoiInterest cf.net.aoiInterest
            systems.Add(D("MU-M05", ConcordiaFlags.SocialChatPanel, typeof(ChatPanel), () => ChatPanel.ProfanityFilterPresent + "|" + ChatPanel.MaxPerMinute + "|" + ChatPanel.Channels.Length, false)); // ChatPanel cf.social.chatPanel
            systems.Add(D("GATE-6", ConcordiaFlags.NetGate6Checklist, typeof(Gate6Checklist), () => Gate6Checklist.GatePassed + "|" + Gate6Checklist.Outstanding.Length, true)); // Gate6Checklist cf.net.gate6Checklist
            systems.Add(D("MU-01", ConcordiaFlags.NetLoadBots, typeof(LoadBots), () => LoadBots.MaxBots + "|" + LoadBots.MaxTicks + "|" + LoadBots.Scope, true)); // LoadBots cf.net.loadBots
            systems.Add(D("WF-10", ConcordiaFlags.NetMovementAuthority, typeof(MovementAuthority), () => MovementAuthority.WithinSpeedBound(1, 1000) + "|" + MovementAuthority.MaxSpeedMps + "|" + MovementAuthority.HeightToleranceM, false)); // MovementAuthority cf.net.movementAuthority
            systems.Add(D("MU-05", ConcordiaFlags.NetOverflowInstances, typeof(OverflowInstances), () => OverflowInstances.PrimaryInstance("0,0") + "|" + OverflowInstances.CellCapacity, false)); // OverflowInstances cf.net.overflowInstances
            systems.Add(D("MU-M08", ConcordiaFlags.SocialPartyDungeon, typeof(PartyDungeon), () => PartyDungeon.LockedOut(0, 1) + "|" + PartyDungeon.EncounterId + "|" + PartyDungeon.CcMoved, false)); // PartyDungeon cf.social.partyDungeon
            systems.Add(D("MU-M07", ConcordiaFlags.UiPartyHud, typeof(PartyHud), () => PartyHud.BarFraction(50.0, 100.0) + "|" + (PartyHud.BarFraction(null, null) == null), false)); // PartyHud cf.ui.partyHud
            systems.Add(D("MU-M06", ConcordiaFlags.SocialPartyInvite, typeof(PartyInvite), () => PartyInvite.MaxPartySize + "|" + PartyInvite.InviteTtlMs + "|" + PartyInvite.States.Length, false)); // PartyInvite cf.social.partyInvite
            systems.Add(D("MU-M09", ConcordiaFlags.NetPresenceVisibility, typeof(PresenceVisibility), () => PresenceVisibility.State(false, 0) + "|" + PresenceVisibility.State(true, 0) + "|" + PresenceVisibility.AwayAfterMs, false)); // PresenceVisibility cf.net.presenceVisibility
            systems.Add(D("MU-M04", ConcordiaFlags.CombatRemotePresentation, typeof(RemoteCombat), () => RemoteCombat.AckAppliesDamage + "|" + RemoteCombat.Kinds.Length, false)); // RemoteCombat cf.combat.remotePresentation
            systems.Add(D("MU-M10", ConcordiaFlags.NetTwoClientTest, typeof(TwoClientTest), () => TwoClientTest.UnityLeg + "|" + TwoClientTest.Steps.Length, true)); // TwoClientTest cf.net.twoClientTest
            // B16 companions/raids/dungeons/localization/accessibility
            systems.Add(D("AU-03", ConcordiaFlags.UiAccessibilityAudit, typeof(AccessibilityAudit), () => AccessibilityAudit.ContrastMin + "|" + AccessibilityAudit.Presentation, false)); // AccessibilityAudit cf.ui.accessibilityAudit
            systems.Add(D("PF-08", ConcordiaFlags.PerfCloudStreamingSpike, typeof(CloudStreamingSpike), () => CloudStreamingSpike.Q17 + "|" + CloudStreamingSpike.PrototypeClaimed, true)); // CloudStreamingSpike cf.perf.cloudStreamingSpike
            systems.Add(D("CP-11", ConcordiaFlags.ContentCompanionsContent, typeof(CompanionsContent), () => CompanionsContent.HonestEmptyReason + "|" + CompanionsContent.Cp03, false)); // CompanionsContent cf.content.companionsContent
            systems.Add(D("AD-03", ConcordiaFlags.PlayDungeonRoster, typeof(DungeonRoster), () => DungeonRoster.Authored + "|" + DungeonRoster.Gap + "|" + DungeonRoster.Target, false)); // DungeonRoster cf.play.dungeonRoster
            systems.Add(D("AU-02", ConcordiaFlags.UiLocalization, typeof(Localization), () => Localization.SourceLocale + "|" + Localization.FakeLocales, false)); // Localization cf.ui.localization
            systems.Add(D("CP-12", ConcordiaFlags.ContentRaidRoster, typeof(RaidRoster), () => RaidRoster.AuthoredRaids + "|" + RaidRoster.PartySize, false)); // RaidRoster cf.content.raidRoster
            systems.Add(D("AD-04", ConcordiaFlags.PlayRaids, typeof(Raids), () => Raids.Loot + "|" + Raids.Bounds, false)); // Raids cf.play.raids
        }
    }
}
