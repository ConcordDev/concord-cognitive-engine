
namespace Concordia.Aura
{
    /// <summary>SY-G06 inventory sync mirror (server wins;
    /// concordia-inventory-sync.js). Delta replay is idempotent by
    /// deltaId; a base-version conflict means re-read the server
    /// snapshot, never overwrite it. cf.gear.inventorySync OFF.</summary>
    public sealed class InventorySync
    {
        public string Version { get; private set; }
        string _lastDeltaId;
        public InventorySync(string version) { Version = version; }
        /// <returns>"applied", "already", or "server-wins".</returns>
        public string Apply(string deltaId, string baseVersion, string newVersion)
        {
            if (deltaId == _lastDeltaId) return "already";
            if (baseVersion != Version) return "server-wins";
            Version = newVersion; _lastDeltaId = deltaId;
            return "applied";
        }
    }
}
