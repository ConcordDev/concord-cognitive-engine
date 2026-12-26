
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-10 mirror. EditMode proof-blocked-runner.</summary>
    public class CourtHubGoreGuardTests
    {
        [Test] public void SuppressionZones()
        {
            Assert.IsTrue(CourtHubGoreGuard.Suppressed("court"));
            Assert.IsTrue(CourtHubGoreGuard.Suppressed("concordia-hub"));
            Assert.IsFalse(CourtHubGoreGuard.Suppressed("tunya"));
            Assert.IsFalse(CourtHubGoreGuard.Suppressed(null));
        }
    }
}
