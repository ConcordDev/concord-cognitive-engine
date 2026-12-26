
namespace Concordia.Aura
{
    /// <summary>SY-C38 skill sheet counts mirror (server wins;
    /// concordia-skill-sheet-counts.js). Counts derive from real
    /// combat events only, deduped; unattributed never guessed.
    /// cf.combat.skillSheetCounts OFF.</summary>
    public static class SkillSheetCounts
    {
        public static string DedupeKey(string kind, string eventId) =>
            string.IsNullOrEmpty(eventId) ? null : kind + ":" + eventId;
    }
}
