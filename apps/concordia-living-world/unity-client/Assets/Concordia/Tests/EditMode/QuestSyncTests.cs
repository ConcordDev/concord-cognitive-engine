
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A05 mirror. EditMode proof-blocked-runner. Flag off
    /// by default, so OnAck must be a no-op without any save claim.</summary>
    public class QuestSyncTests
    {
        [Test] public void FlagOffIsNoOp()
        {
            Assert.IsFalse(ConcordiaFlags.On(QuestSync.QuestSyncFlag));
            Assert.IsFalse(QuestSync.OnAck(true, false, "quest-step", 100.0));
            Assert.IsFalse(QuestSync.OnAck(true, true, "quest-step", 100.0));
            Assert.IsFalse(QuestSync.OnAck(false, false, null, 100.0));
        }
    }
}
