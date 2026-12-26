
namespace Concordia.Aura
{
    public enum BudgetVerdict { Pass, Fail, NotMeasured, Unset, NotApplicable }

    /// <summary>
    /// PF-P07 perf budget probe: one field's median vs its PF-02
    /// budget. Mirror of scripts/concordia/perf-budget.mjs verdict
    /// rules: no sample = NotMeasured (never pass), unset plan
    /// budget (Ultra) = Unset, n/a field (desktop heap) =
    /// NotApplicable. Behind cf.perf.probe (default OFF, PF-01);
    /// real measurement proof-blocked-editor/runner.
    /// </summary>
    public static class PerfBudget
    {
        /// <summary>median &lt; 0 means no sample; budget &lt;= 0 means
        /// unset/n-a (caller distinguishes Ultra vs desktop-heap).</summary>
        public static BudgetVerdict Evaluate(long median, long budget,
            bool budgetUnsetInPlan)
        {
            if (budget <= 0)
                return budgetUnsetInPlan ? BudgetVerdict.Unset
                                         : BudgetVerdict.NotApplicable;
            if (median < 0) return BudgetVerdict.NotMeasured;
            return median <= budget ? BudgetVerdict.Pass : BudgetVerdict.Fail;
        }
    }
}
