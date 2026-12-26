
namespace Concordia.Aura
{
    /// <summary>SY-G09 forge panel mirror (server wins;
    /// concordia-forge-panel.js). Recipes only from real crafting data;
    /// no recipes = honest empty panel, none invented. SY-G02 editor
    /// look labelled. cf.gear.forgePanel OFF.</summary>
    public static class ForgePanel
    {
        public static bool CanCraft(int[] have, int[] need)
        {
            if (have == null || need == null || need.Length == 0
                || have.Length != need.Length) return false;
            for (int i = 0; i < need.Length; i++)
                if (have[i] < need[i]) return false;
            return true;
        }
        public const string EmptyReason = "no-recipes-supplied; panel invents none";
    }
}
