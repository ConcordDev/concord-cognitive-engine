
namespace Concordia.Aura
{
    /// <summary>
    /// SY-C06 stamina model (client prediction mirror of
    /// server/lib/concordia-stamina-model.js; server wins). Rates
    /// cite player-stamina.js tuning, block factor cites
    /// HitResolver 0.55; action costs are tuning-pending config,
    /// not canon. Behind cf.combat.stamina (default OFF).
    /// </summary>
    public sealed class StaminaModel
    {
        public const float RegenRest = 5f;
        public const float DrainSprinting = 1.5f;
        public const float DrainClimbing = 1f;
        public const float DrainSwimming = 0.6f;
        public const float RegenExhausted = 2.5f;
        public const float ExhaustedRecoveryAt = 25f;
        public const float BlockStaminaFactor = 0.55f;
        // Tuning-pending proposals (no source values in tree):
        public const float CostLightAttackProposal = 8f;
        public const float CostHeavyAttackProposal = 16f;
        public const float CostDodgeProposal = 12f;

        public float Value;
        public float Max = 100f;
        public bool Exhausted;

        public StaminaModel(float value)
        {
            Value = value < 0f ? 0f : (value > Max ? Max : value);
            Exhausted = Value <= 0f;
        }

        /// <summary>Atomic spend; false = rejected whole.</summary>
        public bool Spend(float cost)
        {
            if (Exhausted && cost > 0f) return false;
            if (Value < cost) return false;
            Value -= cost;
            if (Value <= 0f) { Value = 0f; Exhausted = true; }
            return true;
        }

        /// <summary>Returns true when the guard breaks (drain
        /// exceeded remaining stamina).</summary>
        public bool BlockDrain(float poiseDamage)
        {
            float want = (poiseDamage > 0f ? poiseDamage : 0f) * BlockStaminaFactor;
            bool broken = want > Value;
            Value -= want < Value ? want : Value;
            if (Value <= 0f) { Value = 0f; Exhausted = true; }
            return broken;
        }

        public void Tick(float dtSec, float ratePerSec)
        {
            if (dtSec < 0f) return;
            float rate = Exhausted ? RegenExhausted : ratePerSec;
            Value += rate * dtSec;
            if (Value > Max) Value = Max;
            if (Value <= 0f && rate < 0f) { Value = 0f; Exhausted = true; }
            else if (Exhausted && Value >= ExhaustedRecoveryAt) Exhausted = false;
        }
    }
}
