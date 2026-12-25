
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-W11 mirror. EditMode proof-blocked-runner.</summary>
    public class CrownRoadsTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(CrownRoads.SpeedTuningPending);
            Assert.AreEqual(20.0, CrownRoads.TravelSecondsEstimate(100), 1e-9);
        }
    }
}
