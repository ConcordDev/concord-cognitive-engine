
namespace Concordia.Aura
{
    /// <summary>
    /// AN-F11 heavy attack presentation plan. Mirror of
    /// scripts/concordia/heavy-attack.mjs: clips real-or-null per
    /// FightStyle name, constants cited from CombatMotion (1.28 /
    /// 0.36 / 0.55) and CombatFeel (shake 0.22/0.12/0.05, trail
    /// 0.22/0.12). Behind cf.anim.combat (default OFF): caller
    /// checks the flag, flag off = legacy. AN-F08 cross-lane;
    /// feel proof-blocked-editor.
    /// </summary>
    public static class HeavyAttackPresentation
    {
        public static string ClipFor(string style, bool heavy)
        {
            switch (style)
            {
                case "Sword": return heavy ? "Great_Sword_Slash" : "One_Hand_Sword_Combo";
                case "MuayThai": return heavy ? "Roundhouse_Kick" : null;
                case "Karate": return heavy ? null : "Punch_Combo";
                case "Generic": return heavy ? "Standing_Melee_Attack_Downward" : null;
                default: return null; // WingChun/Capoeira: named gaps in JS map
            }
        }

        public static float DurationScale(bool heavy) { return heavy ? 1.28f : 1f; }
        public const float ContactFraction = 0.36f;
        public const float ComboOpenFraction = 0.55f;
        public static float ShakeBase(bool heavy, bool connected)
        {
            return connected ? (heavy ? 0.22f : 0.12f) : 0.05f;
        }
        public static float TrailSec(bool heavy) { return heavy ? 0.22f : 0.12f; }
    }
}
