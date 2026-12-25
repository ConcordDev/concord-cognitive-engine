
namespace Concordia.Aura
{
    /// <summary>AD-A32 progression slot mirror (server wins;
    /// concordia-progression-slot.js). Level = 1+sqrt(exp/C) real
    /// curve; Play look proof-blocked-editor.
    /// cf.play.progressionSlot OFF.</summary>
    public static class ProgressionSlot
    {
        public static double LevelFloat(double totalExp, double curveC = 2) =>
            1 + System.Math.Sqrt(System.Math.Max(0, totalExp) / curveC);
        public static double ExpForLevel(double level, double curveC = 2) =>
            curveC * System.Math.Pow(System.Math.Max(1, level) - 1, 2);
    }
}
