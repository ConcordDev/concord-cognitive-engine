
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A24 mirror. EditMode proof-blocked-runner.</summary>
    public class AmbientDensityTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(30, AmbientDensity.Animated(40, 30));
            Assert.AreEqual(5, AmbientDensity.Animated(5, 30));
        }
    }
}
