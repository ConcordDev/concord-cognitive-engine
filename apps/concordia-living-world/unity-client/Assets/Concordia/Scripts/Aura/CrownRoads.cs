
namespace Concordia.Aura
{
    /// <summary>WF-W11 Crown Roads + wayposts mirror (server wins;
    /// concordia-crown-roads.js). cf.hub.crownRoads OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CrownRoads
    {

        public const double WalkSpeedMpsProposal = 5.0;
        public const bool SpeedTuningPending = true;
        public static double TravelSecondsEstimate(double distanceM)
        {
            return distanceM / WalkSpeedMpsProposal;
        }
    }
}
