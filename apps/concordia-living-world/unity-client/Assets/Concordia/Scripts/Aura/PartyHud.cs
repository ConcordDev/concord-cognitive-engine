
namespace Concordia.Aura
{
    /// <summary>MU-M07 Party HUD mirror (server wins;
    /// concordia-party-hud.js). cf.ui.partyHud OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class PartyHud
    {
        // Missing server hp renders unknown (null), never full.
        public static double? BarFraction(double? hp, double? maxHp) =>
            (hp.HasValue && maxHp.HasValue && maxHp.Value > 0)
                ? System.Math.Max(0, System.Math.Min(1, hp.Value / maxHp.Value))
                : (double?)null;
    }
}
