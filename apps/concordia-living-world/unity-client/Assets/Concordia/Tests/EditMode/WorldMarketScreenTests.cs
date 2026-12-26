
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-G15 mirror. EditMode proof-blocked-runner.</summary>
    public class WorldMarketScreenTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("Sparks", WorldMarketScreen.CurrencyLabel);
            Assert.IsNull(WorldMarketScreen.Affordable(null, 5));
            Assert.AreEqual(false, WorldMarketScreen.Affordable(3, 5));
            Assert.AreEqual(true, WorldMarketScreen.Affordable(9, 5));
        }
    }
}
