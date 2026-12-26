
namespace Concordia.Aura
{
    /// <summary>SY-G17 Caravans and trade HUD mirror (server wins;
    /// concordia-caravan-trade-hud.js). cf.hud.caravanTrade OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CaravanTradeHud
    {

        public static string StateFor(double progress)
        {
            if (progress <= 0) return "departing";
            if (progress >= 1) return "arrived";
            return "en-route";
        }
        public const string TradeCurrency = "sparks";
    }
}
