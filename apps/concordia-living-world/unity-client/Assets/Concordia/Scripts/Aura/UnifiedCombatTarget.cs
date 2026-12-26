
namespace Concordia.Aura
{
    /// <summary>
    /// SY-C01 unified combat target (client prediction mirror of
    /// server/lib/concordia-combat-target.js — same eligibility
    /// order and scoring weights, tuning-pending proposals).
    /// GATE-1: consumer adoption is the gate; behind
    /// cf.combat.unifiedTarget (default OFF).
    /// </summary>
    public static class UnifiedCombatTarget
    {
        public const float MaxRangeMProposal = 60f;
        public const float MaxAngleDegProposal = 75f;
        public const float DistanceWeightProposal = 0.6f;
        public const float AngleWeightProposal = 0.4f;
        public const float StickyBonusProposal = 0.15f;

        /// <summary>Rejection reason or null when eligible. Order
        /// matches the server resolver exactly.</summary>
        public static string Rejection(bool isSelf, bool alive, bool hostile,
            bool friendlyFire, float distanceM, float angleDeg, bool lineOfSight)
        {
            if (isSelf) return "self";
            if (!alive) return "dead";
            if (!hostile && !friendlyFire) return "friendly";
            if (distanceM > MaxRangeMProposal) return "out-of-range";
            if (angleDeg > MaxAngleDegProposal || angleDeg < -MaxAngleDegProposal)
                return "outside-angle";
            if (!lineOfSight) return "no-line-of-sight";
            return null;
        }

        public static float Score(float distanceM, float angleDeg, bool isCurrent)
        {
            float abs = angleDeg < 0f ? -angleDeg : angleDeg;
            float score = DistanceWeightProposal * (distanceM / MaxRangeMProposal)
                + AngleWeightProposal * (abs / MaxAngleDegProposal);
            if (isCurrent) score -= StickyBonusProposal;
            return score;
        }
    }
}
