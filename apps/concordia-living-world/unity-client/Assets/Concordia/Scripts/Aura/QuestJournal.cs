
namespace Concordia.Aura
{
    /// <summary>AD-A02 quest journal mirror (server wins;
    /// concordia-quest-journal.js). Entries render server quest state
    /// only; a missing title is named, never invented prose. GATE-1
    /// cross-lane dep labelled. cf.quest.journal OFF.</summary>
    public static class QuestJournal
    {
        public static string ObjectiveLine(bool done, string text,
            int current, int required)
        {
            int shown = current > required ? required : current;
            return (done ? "[x] " : "[ ] ") + text + " " + shown + "/" + required;
        }
        public static string TitleLine(string title, bool titleMissing) =>
            title + (titleMissing ? " (title missing)" : "");
    }
}
