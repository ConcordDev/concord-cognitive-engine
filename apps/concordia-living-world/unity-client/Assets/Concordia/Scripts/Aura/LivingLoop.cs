
namespace Concordia.Aura
{
    /// <summary>AD-02 Living loop generalized mirror (server wins;
    /// concordia-living-loop.js). cf.world.livingLoop OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class LivingLoop
    {

        public static string Status(bool wired, bool failed,
            double durationMs, double budgetMs)
        {
            if (!wired) return "not-wired";
            if (failed) return "failed-isolated";
            return durationMs > budgetMs ? "over-budget-deferred" : "ok";
        }
    }
}
