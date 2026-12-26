
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-P12 mirror. EditMode proof-blocked-runner.</summary>
    public class SubtitlesTextScaleTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(1.6, SubtitlesTextScale.ClampTextScale(3));
            Assert.AreEqual(0.8, SubtitlesTextScale.ClampTextScale(0.1));
            Assert.AreEqual(1200, SubtitlesTextScale.DurationMs(2));
            Assert.AreEqual(7000, SubtitlesTextScale.DurationMs(500));
        }
    }
}
