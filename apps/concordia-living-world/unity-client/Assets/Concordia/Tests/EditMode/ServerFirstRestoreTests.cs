using System.Threading.Tasks;
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>P0-22 parsers + refusal shapes. Bodies are TEST
    /// fixtures shaped like the verified server responses; no network.</summary>
    public class ServerFirstRestoreTests
    {
        [SetUp] public void SetUp() { ConcordiaFlags.ResetForTests(); ServerFirstRestore.ResetForTests(); KitBag.Reset(); }
        [TearDown] public void TearDown() { ConcordiaFlags.ResetForTests(); ServerFirstRestore.ResetForTests(); KitBag.Reset(); }

        static ConcordRest.Result Ok(string body) =>
            new ConcordRest.Result { ok = true, status = 200, body = body };

        [Test]
        public void Parsers_RecordServerValuesVerbatim()
        {
            var report = new ServerFirstRestore.Report();
            ServerFirstRestore.ApplyBalances(report, Ok("{\"ok\":true,\"sparks\":1234,\"concordiaCredits\":7}"));
            Assert.IsTrue(report.wallet.ok);
            Assert.AreEqual(1234, report.sparks);
            Assert.AreEqual(7, report.concordiaCredits);

            ServerFirstRestore.ApplyInventory(report, Ok(
                "{\"ok\":true,\"inventory\":{\"items\":[" +
                "{\"id\":\"sword-1\",\"quantity\":1,\"slot\":null,\"metadata\":{\"name\":\"TEST Sword\",\"type\":\"weapon\"}}," +
                "{\"id\":\"rope\",\"quantity\":2,\"slot\":null,\"metadata\":{}}]," +
                "\"maxSlots\":40,\"equipped\":{\"weapon\":\"sword-1\"}}}"));
            Assert.IsTrue(report.inventory.ok);
            Assert.AreEqual(new[] { "sword-1", "rope" }, report.inventoryItemIds.ToArray());
            Assert.AreEqual("sword-1", report.equippedBySlot["weapon"]);
            Assert.AreEqual(2, KitBag.Items.Count);
            Assert.AreEqual("TEST Sword", KitBag.Items[0].name);
            Assert.AreEqual("sword-1", KitBag.Equipped);

            ServerFirstRestore.ApplyQuests(report, Ok(
                "{\"ok\":true,\"quests\":[{\"id\":\"q1\",\"title\":\"TEST\",\"status\":\"active\"}]}"));
            Assert.AreEqual(new[] { "q1" }, report.activeQuestIds.ToArray());

            ServerFirstRestore.ApplyStanding(report, Ok(
                "{\"ok\":true,\"tier\":\"liked\",\"avg_opinion\":0.42,\"avg_fear\":0.1,\"avg_trust\":0.5,\"sample_size\":9}"));
            Assert.AreEqual("liked", report.reputationTier);
            Assert.AreEqual(0.42, report.reputationAvgOpinion, 1e-9);
            Assert.AreEqual(9, report.reputationSampleSize);
        }

        [Test]
        public void FailedSection_KeepsReason_TouchesNothing()
        {
            var report = new ServerFirstRestore.Report();
            KitBag.Items.Add(new KitBag.Item { id = "kept", name = "kept", kind = "loot", stem = "kept" });
            ServerFirstRestore.ApplyInventory(report,
                new ConcordRest.Result { ok = false, status = 0, reason = "no_gateway", body = "" });
            Assert.IsFalse(report.inventory.ok);
            Assert.AreEqual("no_gateway", report.inventory.reason);
            Assert.AreEqual(1, KitBag.Items.Count, "offline never clears the kit cache");
        }

        [Test]
        public async Task Fetch_FlagOffRefuses_AndNoIdentityIsNoGateway()
        {
            var off = await ServerFirstRestore.FetchAndApply("concordia-hub", "player-1");
            Assert.IsFalse(off.ok);
            Assert.AreEqual("flag_off", off.reason);

            ConcordiaFlags.SetLocal(ConcordiaFlags.SaveServerFirst, true);
            var noId = await ServerFirstRestore.FetchAndApply("concordia-hub", "");
            Assert.IsFalse(noId.ok);
            Assert.AreEqual("no_gateway", noId.reason);
        }
    }
}
