
namespace Concordia.Aura
{
    /// <summary>
    /// PF-P10 light budget verdicts. Mirror of
    /// scripts/concordia/light-budget.mjs: serialized enabled
    /// point+spot lights judged vs the PF-02 profile budget;
    /// runtime count is NotMeasured headless (code creation sites
    /// are not a runtime count — loops/spawners decide in editor,
    /// proof-blocked-editor). Behind cf.perf.probe (default OFF).
    /// </summary>
    public static class LightBudget
    {
        public static BudgetVerdict SerializedVerdict(int enabledPointSpot,
            int profileMaxLights)
        {
            if (profileMaxLights <= 0) return BudgetVerdict.Unset;
            return enabledPointSpot <= profileMaxLights
                ? BudgetVerdict.Pass : BudgetVerdict.Fail;
        }

        public static BudgetVerdict RuntimeVerdict()
        {
            return BudgetVerdict.NotMeasured;
        }
    }
}
