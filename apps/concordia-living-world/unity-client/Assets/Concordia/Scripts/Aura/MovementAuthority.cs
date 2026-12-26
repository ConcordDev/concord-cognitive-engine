
namespace Concordia.Aura
{
    /// <summary>WF-10 Server cell/terrain movement authority mirror (server wins;
    /// concordia-movement-authority.js). cf.net.movementAuthority OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class MovementAuthority
    {
        public const double MaxSpeedMps = 12.0; // tuning-pending
        public const double HeightToleranceM = 3.0;
        public static bool WithinSpeedBound(double distM, double dtMs) =>
            distM <= MaxSpeedMps * (dtMs / 1000.0) + 2.0;
    }
}
