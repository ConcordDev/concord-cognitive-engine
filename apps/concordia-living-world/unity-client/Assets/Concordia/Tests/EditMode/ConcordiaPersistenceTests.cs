using System.Collections.Generic;
using Concordia.Aura;
using Concordia.GameplayCore.Persistence;
using Concordia.WorldSimulation;
using NUnit.Framework;
using UnityEngine;

namespace Concordia.Tests
{
    public class ConcordiaPersistenceTests
    {

        [TearDown]
        public void ClearFactionStandingState()
        {
            FactionStandingBook.Restore(null);
            WorldEventLog.Restore(null);
            WorldMemory.ApplyPersistence(new WorldPersistenceRecord());
        }

        [Test]
        public void UnifiedSimulationSection_RoundTripsStateWithoutSharingRuntimeReferences()
        {
            var source = new WorldSimulationState
            {
                schemaVersion = 1,
                worldSeed = 42,
                clock = new WorldSimulationClock { tick = 17, day = 3, hour = 8.5f, elapsedSeconds = 510f }
            };
            source.npcs.Add(new NpcSocialState
            {
                npcId = "mara",
                displayName = "Mara",
                settlementId = "court",
                currentActivity = "farming",
                stress = 2
            });
            source.relationships.Add(new RelationshipState
            {
                relationshipId = "mara-lyra",
                subjectNpcId = "mara",
                targetNpcId = "lyra",
                kind = RelationshipKind.Friendship,
                strength = 0.75f,
                trust = 0.6f,
                lastInteractionTick = 16
            });

            var record = ConcordiaPersistenceService.CaptureWorldSimulationState(source);
            var envelope = new PersistenceEnvelope();
            envelope.payload.worldSimulation = record;
            var serialized = JsonUtility.ToJson(envelope);
            var decoded = JsonUtility.FromJson<PersistenceEnvelope>(serialized);
            var target = new WorldSimulationService(7);

            Assert.AreEqual(1, decoded.payload.worldSimulation.schemaVersion);
            Assert.IsTrue(ConcordiaPersistenceService.RestoreWorldSimulation(target, decoded.payload.worldSimulation));
            Assert.AreEqual(42, target.State.worldSeed);
            Assert.AreEqual(17, target.State.clock.tick);
            Assert.AreEqual(1, target.State.npcs.Count);
            Assert.AreEqual("mara", target.State.npcs[0].npcId);
            Assert.AreEqual(1, target.State.relationships.Count);
            Assert.AreEqual(RelationshipKind.Friendship, target.State.relationships[0].kind);
            Assert.AreNotSame(source, target.State);
            Assert.AreNotSame(source.npcs[0], target.State.npcs[0]);
        }

        [Test]
        public void LegacyRawSimulationState_IsExplicitlyImported()
        {
            var legacy = new WorldSimulationState
            {
                schemaVersion = 1,
                worldSeed = 99,
                clock = new WorldSimulationClock { tick = 8, day = 2, hour = 4f }
            };
            legacy.creatures.Add(new CreatureState { creatureId = "stag-1", speciesId = "stag", alive = true });
            var target = new WorldSimulationService(1);
            string error;

            var imported = ConcordiaPersistenceService.TryImportLegacyWorldSimulation(
                JsonUtility.ToJson(legacy), target, out error);

            Assert.IsTrue(imported, error);
            Assert.IsNull(error);
            Assert.AreEqual(99, target.State.worldSeed);
            Assert.AreEqual(8, target.State.clock.tick);
            Assert.AreEqual("stag-1", target.State.creatures[0].creatureId);
        }

        [Test]
        public void UnsupportedLegacySimulationSchema_IsRejectedWithoutReplacingState()
        {
            var target = new WorldSimulationService(7);
            var legacy = new WorldSimulationState { schemaVersion = 2, worldSeed = 99 };
            string error;

            var imported = ConcordiaPersistenceService.TryImportLegacyWorldSimulation(
                JsonUtility.ToJson(legacy), target, out error);

            Assert.IsFalse(imported);
            Assert.IsNotNull(error);
            Assert.AreEqual(7, target.State.worldSeed);
        }
    

        [Test]
        public void FactionStandingBook_RoundTripsClampedStandingAndSeparateWitnessHeat()
        {
            FactionStandingBook.Restore(null);
            var standing = FactionStandingBook.Adjust(WorldId.Crime, " Merchant_Collective ", 1.4f, false, "test");
            var heat = FactionStandingBook.AddWitnessHeat(WorldId.Crime, "merchant_collective", 0.75f, "test-witness");
            var snapshot = FactionStandingBook.Snapshot();

            FactionStandingBook.Restore(null);
            Assert.AreEqual(0f, FactionStandingBook.Get(WorldId.Crime, "merchant_collective"));
            Assert.AreEqual(0f, FactionStandingBook.WitnessHeat(WorldId.Crime, "merchant_collective"));

            FactionStandingBook.Restore(snapshot);
            Assert.AreEqual(1f, standing);
            Assert.AreEqual(0.75f, heat);
            Assert.AreEqual(1f, FactionStandingBook.Get(WorldId.Crime, "merchant_collective"));
            Assert.AreEqual(0.75f, FactionStandingBook.WitnessHeat(WorldId.Crime, "merchant_collective"));
            Assert.AreEqual(1f, snapshot[0].standing);
            Assert.AreEqual(0.75f, snapshot[0].witnessHeat);
        }

        [Test]
        public void LegacyWorldMemory_IsImportedIntoCanonicalCache()
        {
            var legacy = new LivingSaveRec
            {
                v = 1,
                plotsCsv = "plot-road:2",
                slices = new[]
                {
                    new WorldSliceRec
                    {
                        world = WorldId.Frontier.ToString(), hour = 14.5f, day = 9,
                        ecology = 0.4f, prices = 1.2f, deadCsv = "scout-1"
                    }
                }
            };
            string error;

            Assert.IsTrue(ConcordiaPersistenceService.TryImportLegacyWorldMemory(JsonUtility.ToJson(legacy), out error), error);
            Assert.IsNull(error);
            Assert.AreEqual(14.5f, WorldMemory.Load(WorldId.Frontier).hour);
            Assert.AreEqual(9, WorldMemory.Load(WorldId.Frontier).day);
            Assert.AreEqual("plot-road:2", WorldMemory.All().plotsCsv);
        }

        [Test]
        public void UnifiedWorldCapture_PreservesMemoryEventLogAndFactionStanding()
        {
            WorldMemory.ApplyPersistence(new WorldPersistenceRecord());
            WorldEventLog.Restore(null);
            FactionStandingBook.Restore(null);
            WorldMemory.Put(WorldId.Crime, new WorldSliceRec { world = WorldId.Crime.ToString(), hour = 11f, day = 4, deadCsv = "broker" });
            WorldEventLog.Record("test-memory", "the broker was remembered", "player", "broker");
            FactionStandingBook.Adjust(WorldId.Crime, "merchant_collective", 0.5f, false, "test-capture");

            var envelope = ConcordiaPersistenceService.Capture();
            var slice = envelope.payload.world.slices.Find(x => x.world == WorldId.Crime.ToString());
            var evt = envelope.payload.world.eventLog.Find(x => x.type == "test-memory");
            var standing = envelope.payload.world.factionStandings.Find(x => x.factionId == "merchant_collective");

            Assert.IsNotNull(slice);
            Assert.AreEqual(11f, slice.hour);
            Assert.IsNotNull(evt);
            Assert.AreEqual("the broker was remembered", evt.text);
            Assert.IsNotNull(standing);
            Assert.AreEqual(0.5f, standing.standing);
        }

        [Test]
        public void FactionStandingIntegration_CoversDialogueQuestAndGuardContracts()
        {
            FactionStandingBook.Restore(null);
            FactionStandingBook.Adjust(WorldId.Hub, "watch", -1f, false, "test-hostility");
            string reason;

            Assert.IsFalse(FactionStandingIntegration.CanDialogue(WorldId.Hub, "watch", out reason));
            Assert.IsFalse(FactionStandingIntegration.CanAcceptQuest(WorldId.Hub, "watch", out reason));
            var reaction = FactionStandingIntegration.EvaluateGuardReaction(WorldId.Hub, "watch", 0.8f, true);
            Assert.IsTrue(reaction.investigate);
            Assert.IsTrue(reaction.pursue);
        }

        [Test]
        public void FactionStandingIntegration_UsesNeutralDefaultsAndBlocksHostileTrade()
        {
            FactionStandingBook.Restore(null);
            string reason;
            Assert.IsTrue(FactionStandingIntegration.CanTrade(WorldId.Hub, "unknown-faction", out reason));
            Assert.AreEqual(1f, FactionStandingIntegration.MarketPriceMultiplier(WorldId.Hub, "unknown-faction"));

            FactionStandingBook.Adjust(WorldId.Hub, "merchant_collective", -1f, false, "test-hostility");
            Assert.IsFalse(FactionStandingIntegration.CanTrade(WorldId.Hub, "merchant_collective", out reason));
            Assert.IsTrue(reason.Contains("refuses"));

            FactionStandingBook.AddWitnessHeat(WorldId.Hub, "merchant_collective", 0.5f, "test-witness");
            Assert.AreEqual(-1f, FactionStandingBook.Get(WorldId.Hub, "merchant_collective"));
            Assert.AreEqual(0.5f, FactionStandingBook.WitnessHeat(WorldId.Hub, "merchant_collective"));
        }

        static PersistencePayload SavedProgress()
        {
            var payload = new PersistencePayload();
            payload.player.hp = 64f;
            payload.player.inventory.Add(new ItemIdentifierRecord { id = "kit-blade", displayName = "Ash Blade", kind = "weapon" });
            payload.quests.completedIds.Add("onboarding-01");
            var active = new ActiveQuestPersistenceRecord { questId = "onboarding-02", world = "Hub" };
            active.objectiveDone.Add(true);
            active.objectiveDone.Add(false);
            payload.quests.active.Add(active);
            payload.skills.group = "combat";
            payload.skills.activeSkill = "spears";
            payload.skills.trainedCount = 7;
            return payload;
        }

        [Test]
        public void PlayerQuestAndSkillSections_RoundTripThroughJson()
        {
            var json = JsonUtility.ToJson(new PersistenceEnvelope { schemaVersion = 1, payload = SavedProgress() });
            var decoded = JsonUtility.FromJson<PersistenceEnvelope>(json).payload;

            Assert.AreEqual(64f, decoded.player.hp);
            Assert.AreEqual("kit-blade", decoded.player.inventory[0].id);
            CollectionAssert.AreEqual(new[] { "onboarding-01" }, decoded.quests.completedIds);
            Assert.AreEqual("onboarding-02", decoded.quests.active[0].questId);
            CollectionAssert.AreEqual(new[] { true, false }, decoded.quests.active[0].objectiveDone);
            Assert.AreEqual("spears", decoded.skills.activeSkill);
            Assert.AreEqual(7, decoded.skills.trainedCount);
        }

        [Test]
        public void SectionsNeverRestored_AreWrittenBackAsLoaded()
        {
            var loaded = SavedProgress();
            loaded.world.activeWorld = "Hub";
            var live = new PersistencePayload();
            live.world.activeWorld = "Crime";

            ConcordiaPersistenceService.KeepUnrestoredSections(live, loaded, new HashSet<string>());

            Assert.AreEqual("onboarding-02", live.quests.active[0].questId);
            Assert.AreEqual(7, live.skills.trainedCount);
            Assert.AreEqual("kit-blade", live.player.inventory[0].id);
            Assert.AreEqual("Crime", live.world.activeWorld, "world memory is always captured live");
        }

        [Test]
        public void RestoredSections_KeepTheirLiveState()
        {
            var loaded = SavedProgress();
            var live = new PersistencePayload();
            live.quests.active.Add(new ActiveQuestPersistenceRecord { questId = "main-arc-01", world = "Hub" });

            ConcordiaPersistenceService.KeepUnrestoredSections(
                live, loaded, new HashSet<string> { ConcordiaPersistenceService.Section.Quests });

            Assert.AreEqual(1, live.quests.active.Count);
            Assert.AreEqual("main-arc-01", live.quests.active[0].questId);
            Assert.AreEqual(7, live.skills.trainedCount, "skills were not restored, so the save keeps them");
        }

        [Test]
        public void WithoutALoadedSave_LiveCaptureIsUntouched()
        {
            var live = new PersistencePayload();
            live.skills.trainedCount = 2;
            ConcordiaPersistenceService.KeepUnrestoredSections(live, null, new HashSet<string>());
            Assert.AreEqual(2, live.skills.trainedCount);
    
        [Test]
        public void ServerFirstStrip_OmitsQuestsSkillsKitNpcsFactions_KeepsLocal()
        {
            var payload = new PersistencePayload();
            payload.quests.active.Add(new ActiveQuestPersistenceRecord { questId = "q1" });
            payload.quests.completedIds.Add("q0");
            payload.skills.activeSkill = "combat";
            payload.player.inventory.Add(new ItemIdentifierRecord { id = "sword" });
            payload.player.heldEquipmentId = "sword";
            payload.player.equippedItemId = "sword";
            payload.npcs.Add(new NpcPersistenceRecord { actorId = "mara" });
            payload.world.factionStandings.Add(new FactionStandingPersistenceRecord { factionId = "court", standing = 3f });
            payload.world.activeWorld = "Sundering";
            payload.consequences.Add(new ConsequenceEventRecord { eventId = "e1" });

            var omitted = ConcordiaPersistenceService.StripServerOwnedSections(payload);

            Assert.AreEqual(new[] { "quests", "skills", "kit", "npcs", "factionStandings" }, omitted.ToArray());
            Assert.AreEqual(0, payload.quests.active.Count);
            Assert.AreEqual(0, payload.quests.completedIds.Count);
            Assert.IsNull(payload.skills.activeSkill);
            Assert.AreEqual(0, payload.player.inventory.Count);
            Assert.IsNull(payload.player.heldEquipmentId);
            Assert.IsNull(payload.player.equippedItemId);
            Assert.AreEqual(0, payload.npcs.Count);
            Assert.AreEqual(0, payload.world.factionStandings.Count);
            // Local sections survive untouched.
            Assert.AreEqual("Sundering", payload.world.activeWorld);
            Assert.AreEqual(1, payload.consequences.Count);
        }

        [Test]
        public void Capture_FlagOffIsLocal_FlagOnIsServerFirstWithMarker()
        {
            ConcordiaFlags.ResetForTests();
            try
            {
                var local = ConcordiaPersistenceService.Capture();
                Assert.AreEqual("local", local.saveAuthority);
                Assert.AreEqual(0, local.omittedServerSections.Count);

                ConcordiaFlags.SetLocal(ConcordiaFlags.SaveServerFirst, true);
                var serverFirst = ConcordiaPersistenceService.Capture();
                Assert.AreEqual("server-first", serverFirst.saveAuthority);
                Assert.AreEqual(5, serverFirst.omittedServerSections.Count);
                Assert.AreEqual(0, serverFirst.payload.quests.active.Count);
                Assert.AreEqual(0, serverFirst.payload.npcs.Count);
                Assert.AreEqual(0, serverFirst.payload.player.inventory.Count);

                // Marker round-trips through JSON; pre-P0-21 saves
                // (no marker fields) decode as local/empty.
                var decoded = JsonUtility.FromJson<PersistenceEnvelope>(JsonUtility.ToJson(serverFirst));
                Assert.AreEqual("server-first", decoded.saveAuthority);
                Assert.AreEqual(5, decoded.omittedServerSections.Count);
                var legacy = JsonUtility.FromJson<PersistenceEnvelope>(
                    "{\"schemaVersion\":1,\"payload\":{}}");
                Assert.IsTrue(string.IsNullOrEmpty(legacy.saveAuthority));
            }
            finally { ConcordiaFlags.ResetForTests(); }
        }

        [Test]
        public void StagedRestore_OneSubsystemPerStep_LocalOnlyUnderServerFirst()
        {
            ConcordiaFlags.ResetForTests();
            try
            {
                ConcordiaFlags.SetLocal(ConcordiaFlags.SaveServerFirst, true);
                var session = ConcordiaPersistenceService.BeginStagedRestore(new PersistenceEnvelope());
                var names = session.RemainingStepNames();
                Assert.AreEqual(session.TotalSteps, names.Length);
                Assert.IsFalse(System.Array.Exists(names, n => n == "quests" || n == "skills" || n == "npcs"),
                    "server-owned sections are not staged under server-first");
                int steps = 0;
                string step;
                while ((step = session.RestoreNextStep()) != null)
                {
                    steps++;
                    Assert.AreEqual(step, session.LastStep);
                    Assert.AreEqual(steps, session.CompletedSteps);
                }
                Assert.AreEqual(session.TotalSteps, steps);
                Assert.IsTrue(session.IsComplete);
                Assert.IsNull(session.RestoreNextStep(), "complete session stays complete");
                Assert.AreEqual(session.TotalSteps, session.StepDurationsMs.Count);
                Assert.GreaterOrEqual(session.MedianStepMs, 0);
            }
            finally { ConcordiaFlags.ResetForTests(); }
        }

        [Test]
        public void StagedRestore_FlagOffStagesLegacyFullSet()
        {
            ConcordiaFlags.ResetForTests();
            var session = ConcordiaPersistenceService.BeginStagedRestore(new PersistenceEnvelope());
            var names = session.RemainingStepNames();
            Assert.IsTrue(System.Array.Exists(names, n => n == "quests"));
            Assert.IsTrue(System.Array.Exists(names, n => n == "skills"));
            Assert.IsTrue(System.Array.Exists(names, n => n == "npcs"));
        }
    }
}
}
