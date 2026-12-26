
namespace Concordia.Aura
{
    /// <summary>SY-C17 death/respawn mirror (server wins;
    /// concordia-death-respawn.js). Server-confirmed only (AD-A13);
    /// penalty from existing death-respawn-flow; Sparks/CC never
    /// charged; presentation mature-gated. cf.mature.deathRespawn OFF.</summary>
    public static class DeathRespawn
    {
        public static bool CanRespawn(bool serverConfirmed, bool penaltyApplied) =>
            serverConfirmed && penaltyApplied;
        public const int SparksCharged = 0;
        public const int CcCharged = 0;
    }
}
