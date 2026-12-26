
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-14 mirror. EditMode proof-blocked-runner.</summary>
    public class BlackMarketCrimeTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(0, BlackMarketCrime.CcMoved);
            Assert.IsTrue(BlackMarketCrime.LicenceGateEnforced);
        }
    }
}
