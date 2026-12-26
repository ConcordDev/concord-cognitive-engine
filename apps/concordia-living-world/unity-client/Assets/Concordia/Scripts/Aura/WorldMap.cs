
namespace Concordia.Aura
{
    /// <summary>AU-W31 World map + minimap markers mirror (server wins;
    /// concordia-world-map.js). cf.hub.worldMap OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class WorldMap
    {

        public const int LayoutPositions = 63;
        public static double ProjectU(double x, double minX, double maxX)
        {
            return (x - minX) / (maxX - minX);
        }
        public static double BearingDeg(double dx, double dz)
        {
            double d = System.Math.Atan2(dx, dz) * 180.0 / System.Math.PI;
            return (d + 360.0) % 360.0;
        }
    }
}
