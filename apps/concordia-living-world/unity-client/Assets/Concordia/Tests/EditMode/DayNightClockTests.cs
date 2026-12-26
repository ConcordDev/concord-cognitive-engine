
using System;
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AR-W28: deterministic sun state. TEST fixture coords.
    /// EditMode proof-blocked-runner; sky look proof-blocked-editor.</summary>
    public class DayNightClockTests
    {
        static long Ms(int y, int mo, int d, int h)
        {
            return new DateTimeOffset(y, mo, d, h, 0, 0, TimeSpan.Zero)
                .ToUnixTimeMilliseconds();
        }

        [Test]
        public void NoonSummerDay_MidnightWinterNight()
        {
            var noon = DayNightClock.Compute(Ms(2026, 6, 21, 17), 41.7, -73.9);
            Assert.IsTrue(noon.Valid);
            Assert.AreEqual(DayPhase.Day, noon.Phase);
            Assert.Greater(noon.ElevationDeg, 40);
            var mid = DayNightClock.Compute(Ms(2026, 12, 21, 5), 41.7, -73.9);
            Assert.AreEqual(DayPhase.Night, mid.Phase);
            Assert.AreEqual(0, mid.Intensity, 1e-9);
        }

        [Test]
        public void InvalidInputsNamed()
        {
            Assert.AreEqual("invalid-latitude",
                DayNightClock.Compute(0, 999, 0).Error);
        }
    }
}
