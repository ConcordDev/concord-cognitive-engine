
namespace Concordia.Aura
{
    /// <summary>AD-A23 NPC schedules S11 mirror (server wins;
    /// concordia-npc-schedules.js). cf.world.npcSchedules OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class NpcSchedules
    {

        public static int BlockForPhase(double phase)
        {
            double p = ((phase % 1.0) + 1.0) % 1.0;
            return (int)(p * 8) % 8;
        }
    }
}
