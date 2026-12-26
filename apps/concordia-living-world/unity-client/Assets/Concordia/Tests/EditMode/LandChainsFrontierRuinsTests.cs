
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A17 mirror. EditMode proof-blocked-runner.</summary>
    public class LandChainsFrontierRuinsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(18, LandChainsFrontierRuins.FrontierQuests + LandChainsFrontierRuins.RuinsQuests);
            Assert.IsFalse(LandChainsFrontierRuins.GrokFound);
        }
    }
}
