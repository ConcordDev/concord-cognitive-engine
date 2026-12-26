
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-08 mirror. EditMode proof-blocked-runner.</summary>
    public class HubKitFamiliesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(796, HubKitFamilies.CatalogHubKitRows);
            Assert.IsTrue(HubKitFamilies.StaysBlocked("blocked_pending"));
            Assert.IsFalse(HubKitFamilies.StaysBlocked("tradeable"));
        }
    }
}
