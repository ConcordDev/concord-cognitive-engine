
namespace Concordia.Aura
{
    /// <summary>AN-06 Creature rig audit + retarget mirror (server wins;
    /// concordia-creature-rig-audit.js). cf.anim.creatureRigAudit OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CreatureRigAudit
    {

        public static string Retarget(string from, string to)
        {
            if (from == to) return "direct";
            if (from == "winged-biped" && to == "biped") return "partial";
            return "refused";
        }
    }
}
