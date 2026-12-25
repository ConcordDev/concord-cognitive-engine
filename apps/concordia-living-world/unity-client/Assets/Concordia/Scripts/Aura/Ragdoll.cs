
namespace Concordia.Aura
{
    /// <summary>MA-05 ragdoll mirror (server wins;
    /// concordia-ragdoll.js). Full mature stack required
    /// (cf.mature + eligible + gore setting != off; Q11 safest
    /// default OFF) else death-anim fallback. Physics is editor
    /// work, proof-blocked-editor. cf.mature.ragdolls OFF.</summary>
    public static class Ragdoll
    {
        public static bool Allowed(bool ragdollFlagOn, bool matureFlagOn,
            bool eligible, string gore) =>
            ragdollFlagOn && matureFlagOn && eligible
            && (gore == "reduced" || gore == "full");
    }
}
