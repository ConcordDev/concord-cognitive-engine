
namespace Concordia.Aura
{
    /// <summary>CP-W12 Sovereign Ruins 6 settlements mirror (server wins;
    /// concordia-ruins-settlements.js). cf.content.ruinsSettlements OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class RuinsSettlements
    {

        public const string Land = "sovereign-ruins";
        public const int ExpectedSettlements = 6;
        public static string ServiceForAnchorKind(string kind) =>
            kind == "trade_zone" ? "trade" :
            kind == "lore_anchor" ? "lore" : null;
        public const string Placement = "proof-blocked-runner";

    }
}
