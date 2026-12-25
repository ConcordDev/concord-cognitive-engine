
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C35 mirror. EditMode proof-blocked-runner.</summary>
    public class LootDropsTests
    {
        [Test] public void ServerRollOnly()
        {
            Assert.IsTrue(LootDrops.AcceptRoll("server", false));
            Assert.IsFalse(LootDrops.AcceptRoll("client", false));
            Assert.IsFalse(LootDrops.AcceptRoll("server", true));
        }
    }
}
