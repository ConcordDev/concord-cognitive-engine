
namespace Concordia.Aura
{
    /// <summary>CP-W03 Market + plaza districts (stalls, storefront anchors) mirror (server wins;
    /// concordia-market-plaza-anchors.js). cf.hub.marketPlaza OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class MarketPlazaAnchors
    {

        public const int MarketAnchors = 6;
        public const int PlazaAnchors = 9;
        public const int MoneyMoved = 0;
        public static int FreeAnchors(int occupied)
        {
            return MarketAnchors + PlazaAnchors - occupied;
        }
    }
}
