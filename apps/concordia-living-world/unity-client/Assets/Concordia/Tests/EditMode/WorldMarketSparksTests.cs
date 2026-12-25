
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-02 mirror. EditMode proof-blocked-runner.</summary>
    public class WorldMarketSparksTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(WorldMarketSparks.CcRefused("concord_coin"));
            Assert.IsFalse(WorldMarketSparks.CanTrade(false, true, "sparks"));
            Assert.IsFalse(WorldMarketSparks.CanTrade(true, false, "sparks"));
            Assert.IsTrue(WorldMarketSparks.CanTrade(true, true, "sparks"));
        }
    }
}
