
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>SY-C01: unified target mirror. EditMode proof-blocked-runner.</summary>
    public class UnifiedCombatTargetTests
    {
        [Test]
        public void RejectionsAndScore()
        {
            Assert.AreEqual("dead", UnifiedCombatTarget.Rejection(
                false, false, true, false, 5f, 10f, true));
            Assert.AreEqual("friendly", UnifiedCombatTarget.Rejection(
                false, true, false, false, 5f, 10f, true));
            Assert.IsNull(UnifiedCombatTarget.Rejection(
                false, true, true, false, 5f, 10f, true));
            Assert.Less(UnifiedCombatTarget.Score(5f, 10f, true),
                UnifiedCombatTarget.Score(5f, 10f, false));
            Assert.Less(UnifiedCombatTarget.Score(4f, 20f, false),
                UnifiedCombatTarget.Score(20f, 5f, false));
        }
    }
}
