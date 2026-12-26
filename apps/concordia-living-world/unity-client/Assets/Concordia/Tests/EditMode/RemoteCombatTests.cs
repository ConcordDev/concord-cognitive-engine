
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M04 mirror. EditMode proof-blocked-runner.</summary>
    public class RemoteCombatTests
    {
        [Test] public void Mirror()
        {
            Assert.IsFalse(RemoteCombat.AckAppliesDamage);
            Assert.AreEqual(3, RemoteCombat.Kinds.Length);
        }
    }
}
