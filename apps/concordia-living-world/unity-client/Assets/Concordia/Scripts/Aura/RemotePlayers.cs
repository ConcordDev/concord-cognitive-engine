
namespace Concordia.Aura
{
    /// <summary>MU-M02 Remote players mirror (server wins;
    /// concordia-remote-players.js). cf.net.remotePlayers OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class RemotePlayers
    {
        public const long StaleMs = 5000; // tuning-pending
        public static double Lerp(double a, double b, double t) =>
            a + (b - a) * System.Math.Max(0, System.Math.Min(1, t));
    }
}
