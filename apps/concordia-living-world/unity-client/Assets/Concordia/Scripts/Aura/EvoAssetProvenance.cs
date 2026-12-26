
namespace Concordia.Aura
{
    /// <summary>CI-06 Crafted/looted to evo-asset mirror (server wins;
    /// concordia-evo-asset-provenance.js). cf.economy.evoAssetProvenance OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class EvoAssetProvenance
    {

        public static bool KnownKind(string kind)
        {
            return kind == "craft" || kind == "loot";
        }
        public static bool Tradeable(string licenseClass)
        {
            return licenseClass == "tradeable";
        }
        public const bool Minted = false;
    }
}
