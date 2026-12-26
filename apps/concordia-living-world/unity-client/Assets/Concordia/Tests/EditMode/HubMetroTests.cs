
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-W02 mirror. EditMode proof-blocked-runner.</summary>
    public class HubMetroTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(6, HubMetro.LayoutDistricts);
            Assert.AreEqual(60, HubMetro.LayoutBuildings);
            Assert.AreEqual(10.0, HubMetro.CentroidAxis(30, 3), 1e-9);
            Assert.IsTrue(double.IsNaN(HubMetro.CentroidAxis(0, 0)));
        }
    }
}
