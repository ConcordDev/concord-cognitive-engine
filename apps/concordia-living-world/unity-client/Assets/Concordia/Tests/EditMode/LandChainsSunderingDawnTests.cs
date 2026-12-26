
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A19 mirror. EditMode proof-blocked-runner.</summary>
    public class LandChainsSunderingDawnTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(18, LandChainsSunderingDawn.SunderingQuests + LandChainsSunderingDawn.DawnQuests);
        }
    }
}
