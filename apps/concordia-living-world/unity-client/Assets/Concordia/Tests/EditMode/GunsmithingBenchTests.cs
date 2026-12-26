
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G11 mirror. EditMode proof-blocked-runner.</summary>
    public class GunsmithingBenchTests
    {
        [Test] public void RequiredSlotsAndCondition()
        {
            Assert.AreEqual(5, GunsmithingBench.RequiredSlots.Length);
            Assert.IsTrue(GunsmithingBench.PartUsable(1));
            Assert.IsFalse(GunsmithingBench.PartUsable(0));
        }
    }
}
