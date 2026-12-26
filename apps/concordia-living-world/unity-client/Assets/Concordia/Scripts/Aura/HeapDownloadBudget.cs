
namespace Concordia.Aura
{
    /// <summary>PF-06 Heap + download budget mirror (server wins;
    /// concordia-heap-download-budget.js). cf.perf.heapDownloadBudget OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class HeapDownloadBudget
    {

        public const long HeapCapBytes = 1638L * 1024 * 1024;
        public const long InitialDownloadCapBytes = 80L * 1024 * 1024;
        public const string HeapStatus = "NOT MEASURED";
        public static bool FitsDownload(long includedBytes)
        {
            return includedBytes <= InitialDownloadCapBytes;
        }
    }
}
