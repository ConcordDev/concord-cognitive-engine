
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A20 mirror. EditMode proof-blocked-runner.</summary>
    public class LandChainsCrucibleTunyaSereTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(21, LandChainsCrucibleTunyaSere.CrucibleQuests + LandChainsCrucibleTunyaSere.TunyaQuests + LandChainsCrucibleTunyaSere.SereQuests);
            Assert.IsFalse(LandChainsCrucibleTunyaSere.HubSereBridgeAuthored);
        }
    }
}
