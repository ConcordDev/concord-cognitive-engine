
namespace Concordia.Aura
{
    /// <summary>PF-P09 Skinned NPC LOD + animator culling mirror (server wins;
    /// concordia-skinned-lod.js). cf.perf.skinnedLod OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class SkinnedLod
    {

        public const float Web2L3M = 60f;
        public const float Web2L2M = 250f;
        public const int Web2MaxSkinned = 30;
        public static string TierFor(float distanceM, float l3M, float l2M)
        {
            if (distanceM <= l3M) return "L3-full";
            if (distanceM <= l2M) return "L2-lod";
            return "beyond-L2";
        }
    }
}
