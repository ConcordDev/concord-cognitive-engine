
using System;
namespace Concordia.Aura
{
    /// <summary>AD-A03 tracker mirror (server wins;
    /// concordia-quest-tracker.js). Waypoint only from a real position
    /// registry entry; authored objectives carry no coords, so missing
    /// is named, never guessed. cf.quest.tracker OFF.</summary>
    public static class QuestTracker
    {
        public static double Distance(double px, double pz, double wx, double wz)
        {
            double dx = wx - px, dz = wz - pz;
            return Math.Round(Math.Sqrt(dx * dx + dz * dz) * 10) / 10;
        }
        public static double BearingDeg(double px, double pz, double wx, double wz)
        {
            double deg = Math.Atan2(wx - px, wz - pz) * 180 / Math.PI;
            return Math.Round(((deg + 360) % 360) * 10) / 10;
        }
        public const string NoCoordsReason = "no-objective-coords";
    }
}
