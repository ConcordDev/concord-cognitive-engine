
namespace Concordia.Aura
{
    /// <summary>AU-P14 Reduced-motion audit mirror (server wins;
    /// concordia-reduced-motion-audit.js). cf.audio.reducedMotionAudit OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ReducedMotionAudit
    {

        public static bool Guarded(string source)
        {
            return source != null && (source.Contains("reducedMotion")
                || source.Contains("ReducedMotion"));
        }
        public static string Gate(bool reducedMotion, string animated,
            string statik)
        {
            return reducedMotion ? statik : animated;
        }
    }
}
