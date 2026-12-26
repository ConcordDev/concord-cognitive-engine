
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C25 mirror. EditMode proof-blocked-runner.</summary>
    public class ProjectileSimTests
    {
        [Test] public void SegmentDistance()
        {
            Assert.AreEqual(0f, ProjectileSim.SegmentPointDistance(
                0,0,0, 10,0,0, 5,0,0), 1e-6f);
            Assert.AreEqual(3f, ProjectileSim.SegmentPointDistance(
                0,0,0, 10,0,0, 5,3,0), 1e-6f);
            Assert.AreEqual(5f, ProjectileSim.SegmentPointDistance(
                0,0,0, 10,0,0, 15,0,0), 1e-6f); // clamped to endpoint
        }
    }
}
