
namespace Concordia.Aura
{
    /// <summary>WF-09 Server interest management (AOI) mirror (server wins;
    /// concordia-aoi-interest.js). cf.net.aoiInterest OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class AoiInterest
    {
        public const double CellM = 64.0; // tuning-pending proposal
        public static string CellKey(double x, double z) =>
            ((long)System.Math.Floor(x / CellM)) + "," +
            ((long)System.Math.Floor(z / CellM));
    }
}
