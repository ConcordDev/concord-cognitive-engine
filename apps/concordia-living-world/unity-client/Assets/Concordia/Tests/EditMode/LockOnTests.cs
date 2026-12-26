
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C12 mirror. EditMode proof-blocked-runner.</summary>
    public class LockOnTests
    {
        [Test] public void BreakRules_HysteresisBandKeeps()
        {
            Assert.IsNull(LockOn.BreakReason(true, 65f, 90f, 0f)); // past acquire, inside break
            Assert.AreEqual("out-of-break-range", LockOn.BreakReason(true, 80f, 0f, 0f));
            Assert.AreEqual("target-dead", LockOn.BreakReason(false, 10f, 0f, 0f));
            Assert.AreEqual("line-of-sight-lost", LockOn.BreakReason(true, 10f, 0f, 1300f));
        }
    }
}
