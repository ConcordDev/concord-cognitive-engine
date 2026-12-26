
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>SY-C06: stamina mirror. EditMode proof-blocked-runner.</summary>
    public class StaminaModelTests
    {
        [Test]
        public void SpendAtomic_BlockBreak_TickRecovery()
        {
            var s = new StaminaModel(20f);
            Assert.IsTrue(s.Spend(StaminaModel.CostHeavyAttackProposal));
            Assert.AreEqual(4f, s.Value, 1e-6f);
            Assert.IsFalse(s.Spend(StaminaModel.CostHeavyAttackProposal));
            Assert.AreEqual(4f, s.Value, 1e-6f); // no partial spend
            var weak = new StaminaModel(5f);
            Assert.IsTrue(weak.BlockDrain(20f)); // guard broken
            Assert.IsTrue(weak.Exhausted);
            weak.Tick(10f, StaminaModel.RegenRest); // exhausted rate 2.5
            Assert.AreEqual(25f, weak.Value, 1e-6f);
            Assert.IsFalse(weak.Exhausted);
        }
    }
}
