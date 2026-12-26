
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C20 mirror. EditMode proof-blocked-runner.</summary>
    public class HostileIdTests
    {
        [Test] public void ShapeValidation()
        {
            Assert.IsTrue(HostileId.IsHostileId("hostile:0123456789abcdef01234567"));
            Assert.IsFalse(HostileId.IsHostileId("hostile:xyz"));
            Assert.IsFalse(HostileId.IsHostileId("npc-123"));
            Assert.IsFalse(HostileId.IsHostileId(null));
        }
    }
}
