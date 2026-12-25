
namespace Concordia.Aura
{
    /// <summary>AR-P02 weapon trails mirror (server wins;
    /// concordia-weapon-trails.js). ReducedMotion suppresses the
    /// trail; SY-C04 dependency labelled; look proof-blocked-editor.
    /// cf.combat.weaponTrails OFF.</summary>
    public static class WeaponTrails
    {
        public const double LifetimeMsProposal = 180; // tuning-pending
        public static bool Suppressed(bool reducedMotion) => reducedMotion;
        public static double Alpha(double ageMs) =>
            ageMs >= LifetimeMsProposal ? 0
            : 0.6 * (1 - ageMs / LifetimeMsProposal);
    }
}
