
namespace Concordia.Aura
{
    /// <summary>CI-02 World market to Sparks mirror (server wins;
    /// concordia-world-market-sparks.js). cf.economy.worldMarketSparks OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class WorldMarketSparks
    {

        public const string Currency = "sparks";
        public static bool CcRefused(string currency)
        {
            return currency == "cc" || currency == "concord_coin"
                || currency == "concordia_credits";
        }
        public static bool CanTrade(bool flagOn, bool listed, string currency)
        {
            return flagOn && listed && currency == Currency;
        }
    }
}
