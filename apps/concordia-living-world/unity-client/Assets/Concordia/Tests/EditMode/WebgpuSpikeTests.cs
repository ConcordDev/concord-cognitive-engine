
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>PF-04 mirror. EditMode proof-blocked-runner.</summary>
    public class WebgpuSpikeTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("Q-Web2", WebgpuSpike.ProfileFor(false));
            Assert.AreEqual("Q-WebGPU", WebgpuSpike.ProfileFor(true));
            Assert.AreEqual("NOT MEASURED", WebgpuSpike.PerfStatus);
        }
    }
}
