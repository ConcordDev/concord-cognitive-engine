
using System;
namespace Concordia.Aura
{
    /// <summary>SY-C15 damage number format mirror
    /// (concordia-damage-numbers.js). Real hit events only;
    /// accessibility toggle off = no numbers.
    /// cf.hud.damageNumbers default OFF.</summary>
    public static class DamageNumbers
    {
        public const float AggregateWindowMsProposal = 350f; // tuning-pending
        public static string Format(float total, bool isCrit, bool enabled)
        {
            if (!enabled || total <= 0f || float.IsNaN(total)) return null;
            return ((int)Math.Round(total)).ToString() + (isCrit ? "!" : "");
        }
    }
}
