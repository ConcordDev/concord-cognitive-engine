
namespace Concordia.Aura
{
    /// <summary>CP-W06 Hub zones mirror (server wins;
    /// concordia-hub-zones.js). cf.hub.zones OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class HubZones
    {

        public const int AuthoredZones = 3;
        public const bool HubCombatDefault = false;
        public const bool HubGoreSuppressed = true;
        public static bool Inside(double x, double z,
            double cx, double cz, double radius)
        {
            double dx = x - cx, dz = z - cz;
            return dx * dx + dz * dz <= radius * radius;
        }
    }
}
