
namespace Concordia.Aura
{
    /// <summary>
    /// AN-F22 shake respects settings. Mirror of
    /// scripts/concordia/shake-settings.mjs. Flag off
    /// (cf.feel.shakeSettings, default): legacy amplitude unchanged.
    /// Flag on: reduced motion drops shake (factor 0), cameraShake
    /// 0..1 scales linearly. ChaseCamera FOV punch stays AN-F21
    /// editor cross-lane; feel proof-blocked-editor.
    /// </summary>
    public static class ShakeSettings
    {
        public const float ReducedMotionShakeFactor = 0f;

        public static float Scale(float baseAmplitude, bool flagOn,
            bool reducedMotion, float cameraShake)
        {
            float b = baseAmplitude > 0f ? baseAmplitude : 0f;
            if (!flagOn) return b;
            if (reducedMotion) return b * ReducedMotionShakeFactor;
            float intensity = cameraShake;
            if (float.IsNaN(intensity)) intensity = 1f;
            if (intensity < 0f) intensity = 0f;
            if (intensity > 1f) intensity = 1f;
            return b * intensity;
        }
    }
}
