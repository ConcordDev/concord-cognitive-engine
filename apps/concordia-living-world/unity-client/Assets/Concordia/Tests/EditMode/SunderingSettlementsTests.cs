
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W13 mirror. EditMode proof-blocked-runner.</summary>
    public class SunderingSettlementsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(8, SunderingSettlements.ExpectedSettlements);
            Assert.AreEqual("fantasy", SunderingSettlements.LandFolder);

        }
    }
}
