
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W19 mirror. EditMode proof-blocked-runner.</summary>
    public class CrucibleSettlementsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(6, CrucibleSettlements.ExpectedSettlements);
            Assert.AreEqual("lattice-crucible", CrucibleSettlements.Land);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.ContentCrucibleSettlements));
        }
    }
}
