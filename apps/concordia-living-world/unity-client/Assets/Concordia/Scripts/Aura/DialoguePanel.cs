
namespace Concordia.Aura
{
    /// <summary>AD-A21 dialogue panel mirror (server wins;
    /// concordia-dialogue-panel.js). Lines/choices only from authored
    /// quest data; choices server-validated; no data = honest empty.
    /// Editor look labelled proof-blocked-editor. cf.quest.dialogue OFF.</summary>
    public static class DialoguePanel
    {
        public static bool ChoiceKnown(string[] validChoiceIds, string choiceId)
        {
            if (validChoiceIds == null || string.IsNullOrEmpty(choiceId))
                return false;
            foreach (var id in validChoiceIds)
                if (id == choiceId) return true;
            return false;
        }
        public const string EmptyReason = "no-dialogue-data-in-authored-quest";
    }
}
