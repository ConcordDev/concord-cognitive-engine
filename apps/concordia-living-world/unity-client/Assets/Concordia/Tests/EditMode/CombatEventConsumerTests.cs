
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C21 mirror. EditMode proof-blocked-runner.</summary>
    public class CombatEventConsumerTests
    {
        [Test] public void ConsumedKinds()
        {
            Assert.IsTrue(CombatEventConsumer.IsConsumed("combat:hit"));
            Assert.IsTrue(CombatEventConsumer.IsConsumed("npc:attack"));
            Assert.IsFalse(CombatEventConsumer.IsConsumed("chat:message"));
        }
    }
}
