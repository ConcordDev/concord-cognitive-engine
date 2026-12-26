
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-W25 mirror. EditMode proof-blocked-runner.</summary>
    public class RegionalRoadsBTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(9, RegionalRoadsB.LandsCovered);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.WorldRegionalRoadsB));
        }
    }
}
