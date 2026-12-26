
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-W35 mirror. EditMode proof-blocked-runner.</summary>
    public class GroundVehiclesTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(50, GroundVehicles.MaxPosDeltaM);
            Assert.AreEqual(0, GroundVehicles.FareChargedCc);
        }
    }
}
