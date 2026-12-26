
namespace Concordia.Aura
{
    /// <summary>SY-C08 parry window mirror (server wins;
    /// concordia-parry.js). Windows tuning-pending proposals.
    /// cf.combat.parry default OFF.</summary>
    public static class ParryRiposte
    {
        public const float WindowOpenMsProposal = 220f;  // tuning-pending
        public const float WindowCloseMsProposal = 40f;  // tuning-pending
        public const float TokenTtlMsProposal = 2500f;   // tuning-pending
        public static string Judge(float parryAtMs, float impactAtMs)
        {
            float lead = impactAtMs - parryAtMs;
            if (lead > WindowOpenMsProposal) return "too-early";
            if (lead < WindowCloseMsProposal) return "too-late";
            return "parried";
        }
    }
}
