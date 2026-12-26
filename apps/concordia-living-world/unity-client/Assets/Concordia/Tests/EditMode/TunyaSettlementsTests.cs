
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W14 mirror. EditMode proof-blocked-runner.</summary>
    public class TunyaSettlementsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(12, TunyaSettlements.ExpectedSettlements);
        }
    }
}
