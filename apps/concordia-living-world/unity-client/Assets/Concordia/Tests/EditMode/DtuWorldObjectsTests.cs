
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-05 mirror. EditMode proof-blocked-runner.</summary>
    public class DtuWorldObjectsTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(DtuWorldObjects.LicencePlaceable("tradeable", false));
            Assert.IsFalse(DtuWorldObjects.LicencePlaceable("in_game_only", true));
            Assert.IsFalse(DtuWorldObjects.LicencePlaceable("blocked_pending", false));
            Assert.IsFalse(DtuWorldObjects.LicencePlaceable("unknown", false));
        }
    }
}
