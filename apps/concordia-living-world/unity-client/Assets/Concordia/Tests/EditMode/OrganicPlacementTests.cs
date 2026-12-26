
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-06 mirror. EditMode proof-blocked-runner.</summary>
    public class OrganicPlacementTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(125,
                OrganicPlacement.CensusRuled + OrganicPlacement.CensusReasoned);
            Assert.AreEqual(OrganicPlacement.StemSeed("flora_hub_rose"),
                OrganicPlacement.StemSeed("flora_hub_rose"));
        }
    }
}
