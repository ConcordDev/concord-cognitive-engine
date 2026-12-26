
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AU-P03: footstep surface plan. EditMode proof-blocked-runner.</summary>
    public class FootstepSurfaceTests
    {
        [Test]
        public void VolumeLogic()
        {
            Assert.AreEqual(0f, FootstepSurface.Plan(0.2f, false, false, 1f), 1e-6f);
            float walk = FootstepSurface.Plan(1.5f, false, false, 1f);
            float run = FootstepSurface.Plan(6f, false, false, 1f);
            Assert.Greater(run, walk);
            Assert.Less(FootstepSurface.Plan(3f, true, false, 1f),
                FootstepSurface.Plan(3f, false, false, 1f));
            Assert.AreEqual(0f, FootstepSurface.Plan(3f, false, false, 0f), 1e-6f);
            Assert.AreNotEqual(FootstepSurface.PitchFor("snow"),
                FootstepSurface.PitchFor("metal"));
        }
    }
}
