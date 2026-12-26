
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AR-P02 mirror. EditMode proof-blocked-runner.</summary>
    public class WeaponTrailsTests
    {
        [Test] public void ReducedMotionAndFade()
        {
            Assert.IsTrue(WeaponTrails.Suppressed(true));
            Assert.AreEqual(0.6, WeaponTrails.Alpha(0), 1e-9);
            Assert.AreEqual(0.0, WeaponTrails.Alpha(180));
        }
    }
}
