
namespace Concordia.Aura
{
    /// <summary>
    /// AN-F13 guard + parry pose. Presentation only — outcome names
    /// are HitResolver's (Core), this never decides resolution.
    /// Mirror of scripts/concordia/guard-parry.mjs. Parry and
    /// guard-break clips are named gaps (null). Parry window is a
    /// tuning-pending proposal. Cross-lane AN-F08/AN-03; behind
    /// cf.anim.combat (default OFF); feel proof-blocked-editor.
    /// </summary>
    public static class GuardParryPresentation
    {
        public const int ParryWindowMsProposal = 180;

        /// <summary>Clip for a guard stance or a Blocked outcome;
        /// null for parry/guard-break gaps and non-guard states.</summary>
        public static string ClipFor(string stance, string outcome, bool shield)
        {
            if (outcome == "Blocked")
                return shield ? "Sword_And_Shield_Impact" : "Block";
            if (outcome != null) return null;
            if (stance == "Guarding")
                return shield ? "Sword_And_Shield_Block_Idle" : "Block";
            return null;
        }
    }
}
