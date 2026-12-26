
namespace Concordia.Aura
{
    /// <summary>MU-05 Overflow instances per cell mirror (server wins;
    /// concordia-overflow-instances.js). cf.net.overflowInstances OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class OverflowInstances
    {
        public const int CellCapacity = 100; // tuning-pending proposal
        public static string PrimaryInstance(string cellKey) =>
            cellKey + "#0";
    }
}
