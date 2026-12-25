
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A03 mirror. EditMode proof-blocked-runner.</summary>
    public class QuestTrackerTests
    {
        [Test] public void GeometryExact()
        {
            Assert.AreEqual(50.0, QuestTracker.Distance(0, 0, 30, 40));
            Assert.AreEqual(36.9, QuestTracker.BearingDeg(0, 0, 30, 40));
            Assert.AreEqual("no-objective-coords", QuestTracker.NoCoordsReason);
        }
    }
}
