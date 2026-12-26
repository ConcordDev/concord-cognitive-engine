
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W07 mirror. EditMode proof-blocked-runner.</summary>
    public class HubTownsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(4, HubTowns.TownCount);
            Assert.AreEqual(6, HubTowns.DistrictsCovered);
            Assert.IsFalse(HubTowns.CanonTownNamesExist);
        }
    }
}
