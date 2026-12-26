
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>PF-08 mirror. EditMode proof-blocked-runner.</summary>
    public class CloudStreamingSpikeTests
    {
        [Test] public void Mirror()
        {
            Assert.That(CloudStreamingSpike.PrototypeClaimed, Is.False);
        }
    }
}
