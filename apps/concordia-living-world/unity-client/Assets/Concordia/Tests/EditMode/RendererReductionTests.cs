
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>PF-P08 mirror. EditMode proof-blocked-runner.</summary>
    public class RendererReductionTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(400, RendererReduction.Web2RendererCap);
            Assert.AreEqual(2, RendererReduction.EstimatedAfter(4, 2));
            Assert.IsTrue(RendererReduction.IsCandidate(3));
            Assert.IsFalse(RendererReduction.IsCandidate(1));
        }
    }
}
