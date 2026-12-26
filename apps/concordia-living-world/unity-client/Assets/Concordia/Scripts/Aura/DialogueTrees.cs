
namespace Concordia.Aura
{
    /// <summary>AD-A22 Authored dialogue trees + S24 mirror (server wins;
    /// concordia-dialogue-trees.js). cf.quest.dialogueTrees OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class DialogueTrees
    {

        public static bool Valid(int broken, int duplicates, int cycles)
        {
            return broken == 0 && duplicates == 0 && cycles == 0;
        }
    }
}
