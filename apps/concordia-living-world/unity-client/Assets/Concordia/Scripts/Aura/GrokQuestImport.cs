
namespace Concordia.Aura
{
    /// <summary>CP-04 Grok side quests to quest content mirror (server wins;
    /// concordia-grok-quest-import.js). cf.content.grokQuestImport OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class GrokQuestImport
    {

        public const string Cp03 = "NOT FOUND in tree; import honest-empty";
        public static bool IsAuthoredObjectiveType(string t) =>
            t == "talk_to" || t == "reach_location" || t == "interact"
            || t == "deliver" || t == "observe" || t == "gather";
        // Full 19-type list lives in concordia-grok-quest-import.js.

    }
}
