using Concordia.Aura;
using Concordia.Aura.Combat;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>SY-C19 EditMode: tracker counts 10 acks, refusals count as
    /// answered, flag-off/offline never starts. Runner proof owed.</summary>
    public class KernelDummyRoundTripTests
    {
        [SetUp]
        public void SetUp() { ConcordiaFlags.ResetForTests(); }

        [TearDown]
        public void TearDown() { ConcordiaFlags.ResetForTests(); }

        [Test]
        public void FlagOffOrOfflineNeverStarts()
        {
            var t = new KernelDummyRoundTrip();
            Assert.False(t.Begin(connected: true), "cf.combat.serverAuthority defaults off");
            ConcordiaFlags.SetLocal(ConcordiaFlags.CombatServerAuthority, true);
            Assert.False(t.Begin(connected: false), "offline unchanged");
            Assert.False(t.Started);
        }

        [Test]
        public void TenAcksPassRefusalsCounted()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.CombatServerAuthority, true);
            var t = new KernelDummyRoundTrip();
            Assert.True(t.Begin(connected: true));
            for (int i = 0; i < KernelDummyRoundTrip.Target; i++)
            {
                t.NoteSent();
                t.NoteAck(ok: i % 2 == 0, reason: i % 2 == 0 ? null : "concordant_law");
            }
            Assert.True(t.Complete);
            Assert.True(t.Passed);
            Assert.AreEqual(10, t.Acked);
            Assert.AreEqual(5, t.Refused);
        }

        [Test]
        public void TimeoutFailsTheRoundTrip()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.CombatServerAuthority, true);
            var t = new KernelDummyRoundTrip();
            Assert.True(t.Begin(connected: true));
            for (int i = 0; i < 9; i++) t.NoteAck(true, null);
            t.NoteTimeout();
            Assert.True(t.Complete);
            Assert.False(t.Passed);
        }
    }
}
