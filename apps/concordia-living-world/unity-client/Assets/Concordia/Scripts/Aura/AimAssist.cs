
using System;
namespace Concordia.Aura
{
    /// <summary>SY-C13 soft aim assist mirror (concordia-aim-assist.js).
    /// Cosine angle falloff + range falloff; disabled = exactly zero.
    /// Numbers tuning-pending. cf.combat.aimAssist default OFF.</summary>
    public static class AimAssist
    {
        public const float ConeHalfAngleDegProposal = 12f;  // tuning-pending
        public const float MaxPullFractionProposal = 0.35f; // tuning-pending
        public const float FullStrengthRangeMProposal = 15f;
        public const float ZeroStrengthRangeMProposal = 60f;
        public static float CorrectionDeg(float offsetDeg, float distanceM,
            bool enabled, float strength)
        {
            if (!enabled || strength <= 0f) return 0f;
            float s = strength > 1f ? 1f : strength;
            float abs = Math.Abs(offsetDeg);
            if (abs == 0f || abs >= ConeHalfAngleDegProposal) return 0f;
            if (distanceM >= ZeroStrengthRangeMProposal) return 0f;
            float angleFalloff = (float)Math.Cos(
                abs / ConeHalfAngleDegProposal * Math.PI / 2.0);
            float rangeFalloff = distanceM <= FullStrengthRangeMProposal ? 1f
                : 1f - (distanceM - FullStrengthRangeMProposal)
                    / (ZeroStrengthRangeMProposal - FullStrengthRangeMProposal);
            return -offsetDeg * MaxPullFractionProposal * s
                * angleFalloff * rangeFalloff;
        }
    }
}
