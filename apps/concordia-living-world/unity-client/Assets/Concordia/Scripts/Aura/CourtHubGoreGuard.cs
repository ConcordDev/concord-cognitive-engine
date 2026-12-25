
namespace Concordia.Aura
{
    /// <summary>MA-10 Court/Hub gore guard mirror (server wins;
    /// concordia-court-hub-gore-guard.js). Gore suppressed in
    /// Court/Hub regardless of settings/flags; MA-02 editor
    /// presentation proof-blocked-editor.
    /// cf.mature.courtHubGoreGuard OFF (suppression also built into
    /// MA-06, safety never depends on this flag).</summary>
    public static class CourtHubGoreGuard
    {
        public static bool Suppressed(string zone)
        {
            if (string.IsNullOrWhiteSpace(zone)) return false;
            string z = zone.Trim().ToLowerInvariant();
            return z == "court" || z.EndsWith("-court")
                || z == "hub" || z == "concordia-hub" || z.EndsWith("-hub");
        }
    }
}
