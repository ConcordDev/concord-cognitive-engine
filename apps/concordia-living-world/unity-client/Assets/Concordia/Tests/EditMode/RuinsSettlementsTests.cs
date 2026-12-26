
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W12 mirror. EditMode proof-blocked-runner.</summary>
    public class RuinsSettlementsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(6, RuinsSettlements.ExpectedSettlements);
            Assert.AreEqual("trade", RuinsSettlements.ServiceForAnchorKind("trade_zone"));
            Assert.IsNull(RuinsSettlements.ServiceForAnchorKind("unknown"));

        }
    }
}
