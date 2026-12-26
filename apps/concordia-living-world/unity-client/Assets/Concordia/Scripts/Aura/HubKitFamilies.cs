
namespace Concordia.Aura
{
    /// <summary>CP-08 HubKit family classification mirror (server wins;
    /// concordia-hubkit-families.js). cf.hub.hubkitFamilies OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class HubKitFamilies
    {

        public const int CatalogHubKitRows = 796;
        public const string UnknownFamily = "unknown";
        public static bool StaysBlocked(string licenseClass)
        {
            return licenseClass == "blocked_pending";
        }
    }
}
