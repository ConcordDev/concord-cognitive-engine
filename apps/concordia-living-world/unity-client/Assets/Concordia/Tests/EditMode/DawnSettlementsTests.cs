
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W18 mirror. EditMode proof-blocked-runner.</summary>
    public class DawnSettlementsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(7, DawnSettlements.ExpectedSettlements);
            Assert.AreEqual("superhero", DawnSettlements.Land);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.ContentDawnSettlements));
        }
    }
}
