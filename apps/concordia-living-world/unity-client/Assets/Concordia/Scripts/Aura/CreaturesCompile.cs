
namespace Concordia.Aura
{
    /// <summary>CP-05 Creatures/bosses to creatures.json + spawn tables mirror (server wins;
    /// concordia-creatures-compile.js). cf.content.creaturesCompile OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CreaturesCompile
    {

        public static string SortKey(string world, string id)
        {
            return world + "/" + id;
        }
    }
}
