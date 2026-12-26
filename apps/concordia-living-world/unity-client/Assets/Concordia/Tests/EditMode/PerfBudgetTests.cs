
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>PF-P07: budget verdicts. EditMode proof-blocked-runner.</summary>
    public class PerfBudgetTests
    {
        [Test]
        public void Verdicts()
        {
            Assert.AreEqual(BudgetVerdict.Pass, PerfBudget.Evaluate(300, 400, false));
            Assert.AreEqual(BudgetVerdict.Fail, PerfBudget.Evaluate(500, 400, false));
            Assert.AreEqual(BudgetVerdict.NotMeasured, PerfBudget.Evaluate(-1, 400, false));
            Assert.AreEqual(BudgetVerdict.Unset, PerfBudget.Evaluate(9000, 0, true));
            Assert.AreEqual(BudgetVerdict.NotApplicable, PerfBudget.Evaluate(9000, 0, false));
        }
    }
}
