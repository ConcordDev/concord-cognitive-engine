
using System;
namespace Concordia.Aura
{
    /// <summary>SY-C07 block frontal arc mirror (server wins;
    /// concordia-block-arc.js). Arc/chip tuning-pending proposals.
    /// cf.combat.blockArc default OFF.</summary>
    public static class BlockArc
    {
        public const float ArcHalfAngleDegProposal = 70f; // tuning-pending
        public const float ChipFractionProposal = 0.1f;   // tuning-pending
        public static float AngleDeltaDeg(float a, float b)
        {
            float d = (a - b) % 360f;
            if (d > 180f) d -= 360f; if (d < -180f) d += 360f;
            return d;
        }
        public static bool InsideArc(float facingDeg, float attackerBearingDeg)
        {
            return Math.Abs(AngleDeltaDeg(attackerBearingDeg, facingDeg))
                <= ArcHalfAngleDegProposal;
        }
    }
}
