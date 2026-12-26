
namespace Concordia.Aura
{
    /// <summary>SY-C35 loot drops mirror (server wins;
    /// concordia-loot-drops.js). The client never rolls: it renders
    /// the server audit record's drops. Unknown species = no table,
    /// tuning-pending, never an invented drop. cf.loot.drops OFF.</summary>
    public static class LootDrops
    {
        public static bool AcceptRoll(string rolledBy, bool clientSuppliedDrops) =>
            rolledBy == "server" && !clientSuppliedDrops;
        public const string NoTableReason = "no-loot-table";
    }
}
