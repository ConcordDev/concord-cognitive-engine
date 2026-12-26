
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W04 mirror. EditMode proof-blocked-runner.</summary>
    public class AcademyObservatoryTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(24, AcademyObservatory.AcademyBuildings
                + AcademyObservatory.ObservatoryBuildings);
            Assert.AreEqual("not-configured",
                AcademyObservatory.StatusFor("service", null));
            Assert.AreEqual("lens-portal",
                AcademyObservatory.StatusFor("lens_portal", "research"));
        }
    }
}
