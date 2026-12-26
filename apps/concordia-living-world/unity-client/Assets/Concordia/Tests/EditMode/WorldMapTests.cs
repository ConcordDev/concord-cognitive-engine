
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-W31 mirror. EditMode proof-blocked-runner.</summary>
    public class WorldMapTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(63, WorldMap.LayoutPositions);
            Assert.AreEqual(0.5, WorldMap.ProjectU(0, -100, 100), 1e-9);
            Assert.AreEqual(0.0, WorldMap.BearingDeg(0, 5), 1e-9);
            Assert.AreEqual(90.0, WorldMap.BearingDeg(5, 0), 1e-9);
        }
    }
}
