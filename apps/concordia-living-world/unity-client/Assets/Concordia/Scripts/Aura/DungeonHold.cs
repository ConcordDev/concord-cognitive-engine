
namespace Concordia.Aura
{
    /// <summary>AD-A29 Dungeon hold flow mirror (server wins;
    /// concordia-dungeon-hold.js). cf.play.dungeonHold OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class DungeonHold
    {
        public const string Idle = "idle";
        public const string Holding = "holding";
        public const string Complete = "complete";
        public const string Failed = "failed";
    }
}
