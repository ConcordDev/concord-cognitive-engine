
namespace Concordia.Aura
{
    /// <summary>AN-F20 Creature locomotion families mirror (server wins;
    /// concordia-creature-locomotion.js). cf.anim.creatureLocomotion OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CreatureLocomotion
    {

        public static string Family(string topology)
        {
            if (topology == null) return null;
            if (topology.StartsWith("winged")) return "winged";
            if (topology == "humanoid") return "biped";
            return topology;
        }
    }
}
