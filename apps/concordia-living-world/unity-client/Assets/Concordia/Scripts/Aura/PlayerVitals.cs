
namespace Concordia.Aura
{
    /// <summary>SY-C16 player vitals derivation mirror
    /// (concordia-vitals.js). Server state only; missing = hidden.
    /// Editor HUD look labelled. cf.hud.playerVitals default OFF.</summary>
    public static class PlayerVitals
    {
        public const float LowHpFractionProposal = 0.3f; // tuning-pending
        public static string HpState(float hp, float maxHp)
        {
            if (float.IsNaN(hp) || float.IsNaN(maxHp) || maxHp <= 0f)
                return "unknown";
            if (hp <= 0f) return "dead";
            return hp / maxHp <= LowHpFractionProposal ? "low" : "ok";
        }
        public static float Fraction(float value, float max)
        {
            if (float.IsNaN(value) || float.IsNaN(max) || max <= 0f) return -1f;
            float c = value < 0f ? 0f : (value > max ? max : value);
            return c / max;
        }
    }
}
