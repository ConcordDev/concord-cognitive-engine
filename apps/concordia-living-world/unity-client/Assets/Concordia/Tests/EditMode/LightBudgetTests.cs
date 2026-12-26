
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>PF-P10: light budget verdicts. EditMode proof-blocked-runner.</summary>
    public class LightBudgetTests
    {
        [Test]
        public void Verdicts()
        {
            Assert.AreEqual(BudgetVerdict.Pass, LightBudget.SerializedVerdict(6, 8));
            Assert.AreEqual(BudgetVerdict.Fail, LightBudget.SerializedVerdict(9, 8));
            Assert.AreEqual(BudgetVerdict.Unset, LightBudget.SerializedVerdict(0, 0));
            Assert.AreEqual(BudgetVerdict.NotMeasured, LightBudget.RuntimeVerdict());
        }
    }
}
