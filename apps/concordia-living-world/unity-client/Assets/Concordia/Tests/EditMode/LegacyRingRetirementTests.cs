
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-13 mirror. EditMode proof-blocked-runner.</summary>
    public class LegacyRingRetirementTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(0, LegacyRingRetirement.Deletions);
            Assert.IsTrue(LegacyRingRetirement.FlagOffLeavesLegacyUntouched);
        }
    }
}
