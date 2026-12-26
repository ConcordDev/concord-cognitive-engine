
namespace Concordia.Aura
{
    /// <summary>CP-W04 Academy + observatory districts mirror (server wins;
    /// concordia-academy-observatory.js). cf.hub.academyObservatory OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class AcademyObservatory
    {

        public const int AcademyBuildings = 13;
        public const int ObservatoryBuildings = 11;
        public const string NotConfigured = "not-configured";
        public static string StatusFor(string source, string lens)
        {
            if (source == "lens_portal" && lens != null) return "lens-portal";
            if (source == "station" && lens != null) return "station-lens";
            return NotConfigured;
        }
    }
}
