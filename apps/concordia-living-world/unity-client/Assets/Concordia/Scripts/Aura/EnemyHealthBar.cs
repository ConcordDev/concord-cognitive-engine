
namespace Concordia.Aura
{
    /// <summary>SY-C14 enemy health bar derivation mirror
    /// (concordia-health-bar.js). Server hp only; missing = hidden,
    /// never invented. cf.hud.enemyHealthBars default OFF.</summary>
    public static class EnemyHealthBar
    {
        /// <summary>Fill fraction, or -1 when the bar must hide
        /// (no server hp / dead / full unless showAtFull).</summary>
        public static float Fraction(float hp, float maxHp, bool showAtFull)
        {
            if (float.IsNaN(hp) || float.IsNaN(maxHp) || maxHp <= 0f) return -1f;
            float clamped = hp < 0f ? 0f : (hp > maxHp ? maxHp : hp);
            if (clamped <= 0f) return -1f;
            float f = clamped / maxHp;
            if (f >= 1f && !showAtFull) return -1f;
            return f;
        }
    }
}
