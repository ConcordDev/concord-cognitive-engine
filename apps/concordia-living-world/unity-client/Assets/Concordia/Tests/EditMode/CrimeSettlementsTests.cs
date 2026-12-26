
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W15 mirror. EditMode proof-blocked-runner.</summary>
    public class CrimeSettlementsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(7, CrimeSettlements.ExpectedSettlements);
        }
    }
}
