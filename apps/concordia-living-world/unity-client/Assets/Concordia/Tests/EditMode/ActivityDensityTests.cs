
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-10 mirror. EditMode proof-blocked-runner.</summary>
    public class ActivityDensityTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(2.0, ActivityDensity.PerSettlement(10, 5), 1e-9);

        }
    }
}
