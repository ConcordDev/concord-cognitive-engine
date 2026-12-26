
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W17 mirror. EditMode proof-blocked-runner.</summary>
    public class FrontierSettlementsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(6, FrontierSettlements.ExpectedSettlements);
            Assert.AreEqual("concord-link-frontier", FrontierSettlements.Land);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.ContentFrontierSettlements));
        }
    }
}
