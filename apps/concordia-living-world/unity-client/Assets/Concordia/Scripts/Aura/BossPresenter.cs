
namespace Concordia.Aura
{
    /// <summary>SY-C31 Boss presenter + bar mirror (server wins;
    /// concordia-boss-presenter.js). cf.hud.bossPresenter OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class BossPresenter
    {

        public const string CrossLane = "SY-C24 editor; runner proof-blocked-runner";
        public const string NoBossReason =
            "no authored boss flag (CP-05); none invented";
        public static int PhaseIndex(double fraction, double[] thresholdsDescending)
        {
            int idx = 0;
            if (thresholdsDescending != null)
                foreach (var t in thresholdsDescending)
                    if (fraction <= t) idx++;
            return idx;
        }

    }
}
