
namespace Concordia.Aura
{
    /// <summary>SY-C23 attack token limits mirror (server pool wins;
    /// concordia-attack-tokens.js). Numbers tuning-pending.
    /// cf.combat.attackTokens default OFF.</summary>
    public static class AttackTokens
    {
        public const int MaxConcurrentAttackersProposal = 2; // tuning-pending
        public const float TokenTtlMsProposal = 4000f;       // tuning-pending
    }
}
