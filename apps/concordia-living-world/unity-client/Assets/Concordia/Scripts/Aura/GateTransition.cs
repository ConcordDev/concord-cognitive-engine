
namespace Concordia.Aura
{
    /// <summary>WF-12 Gate transition + Sere waystone mirror (server wins;
    /// concordia-gate-transition.js). cf.hub.gateTransition OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class GateTransition
    {

        public const int CanonWorldCount = 10;
        public const string SereWorldId = "sere";
        public static bool SereAllowed(bool waystoneAttuned)
        {
            return waystoneAttuned;
        }
        public static double StageFraction(int done, int total)
        {
            return total == 0 ? 0 : (double)done / total;
        }
    }
}
