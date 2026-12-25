
namespace Concordia.Aura
{
    /// <summary>SY-C09 peril counter mirror (server wins;
    /// concordia-peril-counter.js over telegraph-peril substrate).
    /// Windows tuning-pending. cf.combat.perilCounters OFF.</summary>
    public static class PerilCounter
    {
        public const float CounterWindowMsProposal = 500f;      // tuning-pending
        public const float PerfectDodgeWindowMsProposal = 150f; // tuning-pending
        public static string RequiredCounter(string perilKind)
        {
            if (perilKind == "thrust") return "dodge";
            if (perilKind == "sweep") return "jump";
            if (perilKind == "grab") return "break";
            return null;
        }
        public static bool Negates(string perilKind, string action)
        {
            if (perilKind == null) return false;
            if (action == "parry") return true; // universal, per substrate
            return action == RequiredCounter(perilKind);
        }
    }
}
