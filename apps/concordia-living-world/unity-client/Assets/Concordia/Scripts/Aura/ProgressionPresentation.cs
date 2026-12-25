
namespace Concordia.Aura
{
    /// <summary>SY-02 Progression presentation server-driven mirror (server wins;
    /// concordia-progression-presentation.js). cf.play.progressionPresentation OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ProgressionPresentation
    {

        public static bool LevelUp(int beforeLevel, int afterLevel,
            string source)
        {
            return source == "server" && afterLevel > beforeLevel;
        }
    }
}
