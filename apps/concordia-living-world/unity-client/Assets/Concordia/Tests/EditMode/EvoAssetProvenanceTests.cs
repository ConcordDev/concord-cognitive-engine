
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-06 mirror. EditMode proof-blocked-runner.</summary>
    public class EvoAssetProvenanceTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(EvoAssetProvenance.KnownKind("craft"));
            Assert.IsFalse(EvoAssetProvenance.KnownKind("gift"));
            Assert.IsFalse(EvoAssetProvenance.Tradeable("blocked_pending"));
            Assert.IsFalse(EvoAssetProvenance.Minted);
        }
    }
}
