using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>P0-23 ack handling. No live player in EditMode, so
    /// these pin recording + refusal; standing at the anchor is
    /// PlayMode proof (P0-26), proof-blocked-runner.</summary>
    public class PlayerStateSyncTests
    {
        [SetUp] public void SetUp() { ConcordiaFlags.ResetForTests(); PlayerStateSync.ResetForTests(); }
        [TearDown] public void TearDown() { ConcordiaFlags.ResetForTests(); PlayerStateSync.ResetForTests(); }

        [Test]
        public void FlagDefaultsOff()
        {
            Assert.IsFalse(PlayerStateSync.Enabled);
            ConcordiaFlags.SetLocal(ConcordiaFlags.SavePlayerState, true);
            Assert.IsTrue(PlayerStateSync.Enabled);
        }

        [Test]
        public void AckWithAnchor_IsRecordedVerbatim()
        {
            bool stood = PlayerStateSync.ApplyAck(
                "{\"ok\":true,\"state\":{\"worldId\":\"sundering\"," +
                "\"position\":{\"x\":120.5,\"y\":3,\"z\":-44.25},\"yaw\":90}}");
            Assert.IsFalse(stood, "no live player in EditMode");
            Assert.IsTrue(PlayerStateSync.LastAck.ok);
            Assert.AreEqual("sundering", PlayerStateSync.LastAck.state.worldId);
            Assert.AreEqual(120.5f, PlayerStateSync.LastAck.state.position.x);
            Assert.AreEqual(-44.25f, PlayerStateSync.LastAck.state.position.z);
        }

        [Test]
        public void CorruptAndFlagOffAcks_AreRecorded_NotApplied()
        {
            Assert.IsFalse(PlayerStateSync.ApplyAck(
                "{\"ok\":true,\"state\":null,\"reason\":\"corrupt_state\",\"fallback\":\"canon_spawn\"}"));
            Assert.AreEqual("corrupt_state", PlayerStateSync.LastAck.reason);
            Assert.AreEqual("canon_spawn", PlayerStateSync.LastAck.fallback);
            Assert.IsNull(PlayerStateSync.LastAck.state);

            Assert.IsFalse(PlayerStateSync.ApplyAck(
                "{\"ok\":false,\"reason\":\"flag_off\",\"status\":403}"));
            Assert.AreEqual("flag_off", PlayerStateSync.LastAck.reason);

            Assert.IsFalse(PlayerStateSync.ApplyAck("not json"));
            Assert.IsNotNull(PlayerStateSync.LastError);
            Assert.AreEqual("flag_off", PlayerStateSync.LastAck.reason,
                "unreadable frame leaves the last good ack");
        }
    }
}
