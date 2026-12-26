
namespace Concordia.Aura
{
    /// <summary>WF-11 Water, rivers, coasts mirror (server wins;
    /// concordia-water-coasts.js). cf.world.waterCoasts OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class WaterCoasts
    {

        public const string WaterLevelBasis = "caller-supplied estimate; no canon level in height source";
        public const string EditorLook = "proof-blocked-editor";
        public static bool InSwimVolume(double x, double y, double z,
            double minX, double maxX, double minZ, double maxZ,
            double surfaceY, double maxDepth) =>
            x >= minX && x <= maxX && z >= minZ && z <= maxZ
            && y <= surfaceY && y >= surfaceY - maxDepth;

    }
}
