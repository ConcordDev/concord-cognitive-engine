
namespace Concordia.Aura
{
    /// <summary>WF-07 GPU-instanced vegetation/scatter mirror (server wins;
    /// concordia-scatter-instancing.js). cf.world.scatterInstancing OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ScatterInstancing
    {

        public const int StrideFloats = 8;
        public const int StrideBytes = 32;
        public const string Render = "proof-blocked-editor";
        public const string Density = "instancesPerFloraRow tuning-pending estimate";

    }
}
