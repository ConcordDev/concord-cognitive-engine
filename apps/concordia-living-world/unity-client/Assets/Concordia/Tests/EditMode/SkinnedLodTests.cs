
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>PF-P09 mirror. EditMode proof-blocked-runner.</summary>
    public class SkinnedLodTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("L3-full",
                SkinnedLod.TierFor(60, SkinnedLod.Web2L3M, SkinnedLod.Web2L2M));
            Assert.AreEqual("L2-lod",
                SkinnedLod.TierFor(61, SkinnedLod.Web2L3M, SkinnedLod.Web2L2M));
            Assert.AreEqual("beyond-L2",
                SkinnedLod.TierFor(251, SkinnedLod.Web2L3M, SkinnedLod.Web2L2M));
        }
    }
}
