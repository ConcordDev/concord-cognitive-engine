
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W16 mirror. EditMode proof-blocked-runner.</summary>
    public class GridSettlementsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(7, GridSettlements.ExpectedSettlements);
        }
    }
}
