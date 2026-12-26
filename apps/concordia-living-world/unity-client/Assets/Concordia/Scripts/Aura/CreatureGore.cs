
namespace Concordia.Aura
{
    /// <summary>MA-07 Creature gore by family mirror (server wins;
    /// concordia-creature-gore.js). cf.mature.creatureGore OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CreatureGore
    {

        public static bool NoBlood(string family)
        {
            return family == "undead" || family == "construct"
                || family == "amorphous" || family == "sprite"
                || family == "drift-kin";
        }
    }
}
