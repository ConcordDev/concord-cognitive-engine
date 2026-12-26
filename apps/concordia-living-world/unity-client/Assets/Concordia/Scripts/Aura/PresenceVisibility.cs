
namespace Concordia.Aura
{
    /// <summary>MU-M09 Visibility + presence mirror (server wins;
    /// concordia-presence-visibility.js). cf.net.presenceVisibility OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class PresenceVisibility
    {
        public const long AwayAfterMs = 120000; // tuning-pending
        public static string State(bool offline, long idleMs) =>
            offline ? "offline" : (idleMs > AwayAfterMs ? "away" : "online");
    }
}
