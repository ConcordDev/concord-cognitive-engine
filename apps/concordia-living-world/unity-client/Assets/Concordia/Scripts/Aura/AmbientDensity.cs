
namespace Concordia.Aura
{
    /// <summary>AD-A24 Ambient life density mirror (server wins;
    /// concordia-ambient-density.js). cf.world.ambientDensity OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class AmbientDensity
    {

        public static int Animated(int active, int cap)
        {
            return cap < 0 || active < cap ? active : cap;
        }
    }
}
