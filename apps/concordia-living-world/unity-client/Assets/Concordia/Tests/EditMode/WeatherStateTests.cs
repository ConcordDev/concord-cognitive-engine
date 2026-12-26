
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AR-W29: weather machine/season. EditMode proof-blocked-runner.</summary>
    public class WeatherStateTests
    {
        [Test]
        public void Edges()
        {
            Assert.IsTrue(WeatherState.CanTransition(WeatherKind.Clear, WeatherKind.Overcast));
            Assert.IsFalse(WeatherState.CanTransition(WeatherKind.Clear, WeatherKind.Storm));
            Assert.IsTrue(WeatherState.CanTransition(WeatherKind.Rain, WeatherKind.Rain));
        }

        [Test]
        public void Seasons()
        {
            Assert.AreEqual(Season.Winter, WeatherState.SeasonFor(1, false));
            Assert.AreEqual(Season.Summer, WeatherState.SeasonFor(1, true));
            Assert.AreEqual(Season.Summer, WeatherState.SeasonFor(7, false));
        }
    }
}
