
namespace Concordia.Aura
{
    /// <summary>AD-A11 craft/cook/consume/gather objectives mirror (server wins;
    /// concordia-craft-objectives.js). cf.quest.craftObjectives OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CraftObjectives
    {

        public static int Cap(int current, int amount, int required)
        {
            int next = current + amount;
            return next > required ? required : next;
        }
    }
}
