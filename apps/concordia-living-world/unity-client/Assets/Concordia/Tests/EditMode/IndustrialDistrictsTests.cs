
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W05 mirror. EditMode proof-blocked-runner.</summary>
    public class IndustrialDistrictsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(24, IndustrialDistricts.IndustrialBuildings
                + IndustrialDistricts.RiversideBuildings
                + IndustrialDistricts.LandingPads);
            Assert.AreEqual("non-physics Concordia design",
                IndustrialDistricts.CreativeDesignClass);
        }
    }
}
