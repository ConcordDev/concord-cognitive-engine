
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-05 mirror. EditMode proof-blocked-runner.</summary>
    public class RagdollTests
    {
        [Test] public void GateStack()
        {
            Assert.IsFalse(Ragdoll.Allowed(true, true, true, "off"));
            Assert.IsFalse(Ragdoll.Allowed(true, true, false, "full"));
            Assert.IsFalse(Ragdoll.Allowed(false, true, true, "full"));
            Assert.IsTrue(Ragdoll.Allowed(true, true, true, "reduced"));
        }
    }
}
