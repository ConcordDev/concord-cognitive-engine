
namespace Concordia.Aura
{
    /// <summary>CI-05 DTUs as in-world objects mirror (server wins;
    /// concordia-dtu-world-objects.js). cf.economy.dtuWorldObjects OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class DtuWorldObjects
    {

        public static bool LicencePlaceable(string licenseClass, bool isRaw)
        {
            if (licenseClass == "blocked_pending") return false;
            if (licenseClass == "unknown") return false;
            if (isRaw && licenseClass == "in_game_only") return false;
            return licenseClass == "tradeable"
                || licenseClass == "in_game_only";
        }
    }
}
