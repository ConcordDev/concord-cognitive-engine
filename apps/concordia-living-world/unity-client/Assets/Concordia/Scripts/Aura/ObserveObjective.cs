
namespace Concordia.Aura
{
    /// <summary>AD-A06 observe objective mirror (server wins;
    /// concordia-observe-objective.js). Report must match authored
    /// objective; position check only when server knows positions.
    /// cf.quest.observeObjective OFF.</summary>
    public static class ObserveObjective
    {
        public const double RadiusMProposal = 30; // tuning-pending
        public static bool WithinRadius(double distanceM) =>
            distanceM <= RadiusMProposal;
    }
}
