
namespace Concordia.Aura
{
    /// <summary>MA-03 Wound states mirror (server wins;
    /// concordia-wound-states.js). cf.mature.woundStates OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class WoundStates
    {

        public const double CriticalBelow = 0.25;
        public static string StateFor(double hp, double maxHp)
        {
            if (maxHp <= 0) return "unknown";
            double f = System.Math.Max(0, System.Math.Min(1, hp / maxHp));
            if (hp <= 0) return "down";
            if (f <= CriticalBelow) return "critical";
            if (f <= 0.5) return "wounded";
            if (f <= 0.75) return "grazed";
            return "unhurt";
        }
        // Gore default off (Q11 pending); Court/Hub always suppressed.
        public static bool GoreAllowed(string zone, bool eligible,
            bool flagOn, string storedGore)
        {
            if (zone == "hub" || zone == "court") return false;
            return eligible && flagOn && storedGore != null
                && storedGore != "off";
        }
    }
}
