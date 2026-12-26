
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A18 mirror. EditMode proof-blocked-runner.</summary>
    public class LandChainsCrimeGridTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(18, LandChainsCrimeGrid.CrimeQuests + LandChainsCrimeGrid.GridQuests);
        }
    }
}
