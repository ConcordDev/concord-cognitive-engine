
namespace Concordia.Aura
{
    /// <summary>AN-F24 animation validation mirror (server wins;
    /// concordia-anim-validation.js). Broken mappings fail, missing
    /// clips are named gaps never substituted; editor pass
    /// proof-blocked-editor. cf.anim.validationPass OFF.</summary>
    public static class AnimValidation
    {
        public static bool Reconciles(int total, int mapped, int missing,
            int broken) => total == mapped + missing + broken;
        public static bool Passes(int total, int mapped, int missing,
            int broken) => Reconciles(total, mapped, missing, broken)
            && broken == 0;
    }
}
