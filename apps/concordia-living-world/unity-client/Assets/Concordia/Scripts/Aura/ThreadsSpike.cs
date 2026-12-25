
namespace Concordia.Aura
{
    /// <summary>PF-05 Threads spike (COOP/COEP) mirror (server wins;
    /// concordia-threads-spike.js). cf.perf.threadsSpike OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ThreadsSpike
    {

        public const string Coop = "same-origin";
        public const string Coep = "require-corp";
        public const bool WiredIntoServer = false;
        public static string ModeFor(bool isolated, bool sharedArrayBuffer)
        {
            return isolated && sharedArrayBuffer
                ? "multithreaded" : "single-thread-fallback";
        }
    }
}
