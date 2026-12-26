
namespace Concordia.Aura
{
    /// <summary>AD-A09 time_window objective mirror (server wins;
    /// concordia-time-window.js). cf.quest.timeWindow OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class TimeWindowObjective
    {

        public static bool PhaseIn(double phase, double from, double to)
        {
            double p = ((phase % 1.0) + 1.0) % 1.0;
            return from <= to ? (p >= from && p < to)
                              : (p >= from || p < to);
        }
    }
}
