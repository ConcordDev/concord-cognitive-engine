using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>PF-01: formatter contract; missing fields are "na",
    /// never zero-filled measurements. EditMode proof-blocked-runner.</summary>
    public class PerfProbeTests
    {
        [Test]
        public void Format_FullSample()
        {
            var line = PerfProbe.Format(new PerfSample
            {
                Surface = "chrome-m2", Profile = "Q-Web2", BuildSha = "abc123",
                Fps = 59.9f, Renderers = 380, Skinned = 24,
                RealtimePointLights = 8, DrawCalls = 512, HeapBytes = 123456789L,
            });
            Assert.AreEqual("[PerfProbe] surface=chrome-m2 profile=Q-Web2 build=abc123 " +
                "fps=59.9 renderers=380 skinned=24 lights=8 drawCalls=512 heapBytes=123456789",
                line);
        }

        [Test]
        public void Format_MissingFieldsAreNaNotZero()
        {
            var line = PerfProbe.Format(new PerfSample { Surface = "desktop-player" });
            StringAssert.Contains("fps=na", line);
            StringAssert.Contains("heapBytes=na", line);
            StringAssert.DoesNotContain("fps=0", line);
        }
    }
}
