
namespace Concordia.Aura
{
    /// <summary>SY-C11 hitstop mirror (concordia-hitstop.js over
    /// impact-feel SEVERITY_FEEL). Reduced motion: shake 0 (AN-F22),
    /// hitstop scaled (proposal). cf.feel.hitstop default OFF.</summary>
    public static class HitstopImpact
    {
        public const float ReducedMotionHitstopScaleProposal = 0.25f;
        public static float TargetHitstopMs(string severity, bool reducedMotion)
        {
            float ms = severity == "flinch" ? 55f
                : severity == "rocked" ? 150f
                : severity == "knockdown" ? 205f : 0f; // impact-feel.js
            return reducedMotion ? ms * ReducedMotionHitstopScaleProposal : ms;
        }
        public static float ShakeFactor(bool reducedMotion, float cameraShake)
        {
            if (reducedMotion) return 0f;
            return cameraShake < 0f ? 0f : (cameraShake > 1f ? 1f : cameraShake);
        }
    }
}
