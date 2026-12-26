
namespace Concordia.Aura
{
    /// <summary>SY-C12 lock-on break rules mirror (server wins;
    /// concordia-lock-on.js over SY-C01 resolver). Thresholds
    /// tuning-pending. AN-F21 camera wiring labelled editor dep.
    /// cf.combat.lockOn default OFF.</summary>
    public static class LockOn
    {
        public const float BreakRangeMProposal = 75f;    // tuning-pending
        public const float BreakAngleDegProposal = 110f; // tuning-pending
        public const float LosGraceMsProposal = 1200f;   // tuning-pending
        public static string BreakReason(bool alive, float distanceM,
            float angleDeg, float losLostForMs)
        {
            if (!alive) return "target-dead";
            if (distanceM > BreakRangeMProposal) return "out-of-break-range";
            if (angleDeg > BreakAngleDegProposal
                || angleDeg < -BreakAngleDegProposal)
                return "outside-break-angle";
            if (losLostForMs > LosGraceMsProposal)
                return "line-of-sight-lost";
            return null;
        }
    }
}
