
namespace Concordia.Aura
{
    /// <summary>CP-10 Activity density compiler mirror (server wins;
    /// concordia-activity-density.js). cf.content.activityDensity OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ActivityDensity
    {

        public const string TargetsBasis =
            "caller-supplied labelled estimates; no plan 4.11 target table in tree";
        public static double PerSettlement(double count, double settlements) =>
            settlements > 0 ? count / settlements : 0;

    }
}
