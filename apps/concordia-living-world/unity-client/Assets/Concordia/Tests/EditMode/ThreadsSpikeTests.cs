
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>PF-05 mirror. EditMode proof-blocked-runner.</summary>
    public class ThreadsSpikeTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("same-origin", ThreadsSpike.Coop);
            Assert.AreEqual("require-corp", ThreadsSpike.Coep);
            Assert.IsFalse(ThreadsSpike.WiredIntoServer);
            Assert.AreEqual("single-thread-fallback",
                ThreadsSpike.ModeFor(false, true));
            Assert.AreEqual("multithreaded", ThreadsSpike.ModeFor(true, true));
        }
    }
}
