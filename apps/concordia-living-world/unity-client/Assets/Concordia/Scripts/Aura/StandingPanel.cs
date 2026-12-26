
namespace Concordia.Aura
{
    /// <summary>AD-A25 Standing panel per country mirror (server wins;
    /// concordia-standing-panel.js). cf.standing.panel OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class StandingPanel
    {

        public static string TierFor(double? score)
        {
            if (!score.HasValue) return "neutral"; // labelled no-record
            if (score.Value >= 75) return "exalted";
            if (score.Value >= 40) return "honored";
            if (score.Value >= 15) return "friendly";
            if (score.Value >= -14) return "neutral";
            if (score.Value >= -49) return "hostile";
            return "hated";
        }
    }
}
