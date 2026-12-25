
namespace Concordia.Aura
{
    /// <summary>AD-01 quest authority mirror (server wins;
    /// concordia-quest-authority-unify.js). One authority: quest-engine
    /// tables + quest:report. Legacy sim/complete paths redirect only
    /// behind cf.quest.authority; flag off = existing paths unchanged.
    /// cf.quest.authority OFF.</summary>
    public static class QuestAuthority
    {
        public static string Route(string action, bool flagOn)
        {
            bool legacy = action == "sim-quests" || action == "complete-legacy";
            if (legacy && flagOn) return "authority-redirect";
            if (legacy) return "legacy-unchanged";
            return "authority";
        }
    }
}
