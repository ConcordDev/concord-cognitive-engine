
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-11 mirror. EditMode proof-blocked-runner.</summary>
    public class LensDistrictsTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(LensDistricts.TransitionAllowed(true, 5, 5));
            Assert.IsFalse(LensDistricts.TransitionAllowed(true, 2, 5));
            Assert.IsFalse(LensDistricts.TransitionAllowed(false, 99, 0));
        }
    }
}
