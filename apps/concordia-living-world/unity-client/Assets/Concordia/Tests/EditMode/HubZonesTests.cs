
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W06 mirror. EditMode proof-blocked-runner.</summary>
    public class HubZonesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(3, HubZones.AuthoredZones);
            Assert.IsFalse(HubZones.HubCombatDefault);
            Assert.IsTrue(HubZones.HubGoreSuppressed);
            Assert.IsTrue(HubZones.Inside(60, 40, 60, 40, 30));
            Assert.IsFalse(HubZones.Inside(0, 0, 60, 40, 30));
        }
    }
}
