
namespace Concordia.Aura
{
    /// <summary>CP-W26 Wilderness POIs (a) mirror (server wins;
    /// concordia-wilderness-pois.js). cf.content.wildernessPois OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class WildernessPois
    {

        public const string Gap =
            "no authored wilderness POI table; midpoints derived candidates";
        public static bool IsRedacted(bool discovered) => !discovered;
        public const string BlockedLicence = "blocked_pending"; // never dressing asset

    }
}
