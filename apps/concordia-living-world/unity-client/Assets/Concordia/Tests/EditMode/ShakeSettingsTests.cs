
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F22: shake scaling. EditMode proof-blocked-runner.</summary>
    public class ShakeSettingsTests
    {
        [Test]
        public void FlagOff_LegacyUnchanged()
        {
            Assert.AreEqual(0.22f, ShakeSettings.Scale(0.22f, false, true, 0f), 1e-6f);
        }

        [Test]
        public void FlagOn_ReducedMotionDrops_IntensityScalesAndClamps()
        {
            Assert.AreEqual(0f, ShakeSettings.Scale(0.22f, true, true, 1f), 1e-6f);
            Assert.AreEqual(0.11f, ShakeSettings.Scale(0.22f, true, false, 0.5f), 1e-6f);
            Assert.AreEqual(0.22f, ShakeSettings.Scale(0.22f, true, false, 7f), 1e-6f);
            Assert.AreEqual(0f, ShakeSettings.Scale(0.22f, true, false, -2f), 1e-6f);
            Assert.AreEqual(0.22f, ShakeSettings.Scale(0.22f, true, false, float.NaN), 1e-6f);
        }
    }
}
