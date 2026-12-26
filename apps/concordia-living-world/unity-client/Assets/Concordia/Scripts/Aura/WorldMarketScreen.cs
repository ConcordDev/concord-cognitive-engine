
namespace Concordia.Aura
{
    /// <summary>CI-G15 World market screen (Sparks) mirror (server wins;
    /// concordia-world-market-screen.js). cf.economy.worldMarketScreen OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class WorldMarketScreen
    {

        public const string CurrencyLabel = "Sparks";
        // Missing balance is unknown (null), never zero.
        public static bool? Affordable(long? balance, long total)
        {
            if (!balance.HasValue) return null;
            return balance.Value >= total;
        }
    }
}
