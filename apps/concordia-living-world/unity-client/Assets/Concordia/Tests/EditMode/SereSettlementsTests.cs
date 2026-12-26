
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W20 mirror. EditMode proof-blocked-runner.</summary>
    public class SereSettlementsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(11, SereSettlements.ExpectedSettlements);
            Assert.AreEqual("sere", SereSettlements.Land);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.ContentSereSettlements));
        }
    }
}
