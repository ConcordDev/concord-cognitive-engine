
namespace Concordia.Aura
{
    /// <summary>AR-12 One family resolver mirror (server wins;
    /// concordia-family-resolver.js). cf.assets.familyResolver OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class FamilyResolver
    {

        public const int CatalogRows = 25823;
        public const int BlockedPendingRows = 12993;
        public static bool Resolvable(string licenseClass)
        {
            return licenseClass == "tradeable"
                || licenseClass == "in_game_only";
        }
    }
}
