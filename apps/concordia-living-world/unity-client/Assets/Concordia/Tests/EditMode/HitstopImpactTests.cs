
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C11 mirror. EditMode proof-blocked-runner.</summary>
    public class HitstopImpactTests
    {
        [Test] public void SeverityTable_ReducedMotion()
        {
            Assert.AreEqual(150f, HitstopImpact.TargetHitstopMs("rocked", false), 1e-6f);
            Assert.AreEqual(37.5f, HitstopImpact.TargetHitstopMs("rocked", true), 1e-6f);
            Assert.AreEqual(0f, HitstopImpact.ShakeFactor(true, 1f), 1e-6f);
            Assert.AreEqual(1f, HitstopImpact.ShakeFactor(false, 2f), 1e-6f);
        }
    }
}
