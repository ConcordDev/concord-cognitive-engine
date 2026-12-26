
namespace Concordia.Aura
{
    /// <summary>AD-A08 stealth_traverse objective mirror (server wins;
    /// concordia-stealth-objective.js). cf.quest.stealthTraverse OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class StealthObjective
    {

        public static bool Passes(bool serverKnown, bool detected)
        {
            return serverKnown && !detected;
        }
    }
}
