
namespace Concordia.Aura
{
    /// <summary>AD-A16 Hub stories mirror (server wins;
    /// concordia-hub-stories.js). cf.quest.hubStories OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class HubStories
    {

        public static string Attribution(bool hubTagged, bool worldField)
        {
            if (hubTagged) return "authored-tag";
            if (worldField) return "authored-world-field";
            return "unattributed-in-authored-data";
        }
    }
}
