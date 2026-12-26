
namespace Concordia.Aura
{
    /// <summary>PF-04 WebGPU spike mirror (server wins;
    /// concordia-webgpu-spike.js). cf.perf.webgpuSpike OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class WebgpuSpike
    {

        public const string FallbackProfile = "Q-Web2";
        public const string WebGpuProfile = "Q-WebGPU";
        public const string PerfStatus = "NOT MEASURED";
        public static string ProfileFor(bool adapterAcquired)
        {
            return adapterAcquired ? WebGpuProfile : FallbackProfile;
        }
    }
}
