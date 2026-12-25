
namespace Concordia.Aura
{
    /// <summary>SY-G10 craft path mirror (server wins;
    /// concordia-craft-path.js). Production crafting stays
    /// POST /api/crafting/execute; this layer validates/plans only.
    /// No Sparks cost exists in craft-engine: never charged.
    /// cf.gear.craftPath OFF.</summary>
    public static class CraftPath
    {
        public const string ExecuteEndpoint = "/api/crafting/execute";
        public static bool PlanOk(bool recipeKnown, bool outputKnown,
            int[] have, int[] need) =>
            recipeKnown && outputKnown && ForgePanel.CanCraft(have, need);
    }
}
