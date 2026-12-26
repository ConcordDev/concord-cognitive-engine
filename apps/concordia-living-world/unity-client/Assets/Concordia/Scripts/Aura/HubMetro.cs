
namespace Concordia.Aura
{
    /// <summary>WF-W02 Hub metro from server layout mirror (server wins;
    /// concordia-hub-metro.js). cf.hub.metro OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class HubMetro
    {

        public const int LayoutDistricts = 6;
        public const int LayoutBuildings = 60;
        public const int LayoutLandingPads = 3;
        public static double CentroidAxis(double sum, int count)
        {
            return count == 0 ? double.NaN : sum / count;
        }
    }
}
