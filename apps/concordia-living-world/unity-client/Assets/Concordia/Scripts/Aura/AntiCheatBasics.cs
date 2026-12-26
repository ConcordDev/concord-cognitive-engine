
namespace Concordia.Aura
{
    /// <summary>MU-02 Anti-cheat basics mirror (server wins;
    /// concordia-anti-cheat-basics.js). cf.net.antiCheat OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class AntiCheatBasics
    {
        public const int MaxMovesPerSecond = 30; // tuning-pending
        public const string DefaultMode = "log-only";
        public static bool Enforces(bool enabled, bool enforce) =>
            enabled && enforce;
    }
}
