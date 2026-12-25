
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-09 mirror. EditMode proof-blocked-runner.</summary>
    public class LootIdentityTests
    {
        [Test] public void StableIdShapeOnly()
        {
            Assert.IsTrue(LootIdentity.IsHostileId(
                "hostile:0123456789abcdef01234567"));
            Assert.IsFalse(LootIdentity.IsHostileId("session-random-123"));
            Assert.IsFalse(LootIdentity.IsHostileId(null));
        }
    }
}
