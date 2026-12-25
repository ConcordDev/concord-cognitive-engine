
namespace Concordia.Aura
{
    /// <summary>
    /// AU-P03 footsteps by surface. Mirror of
    /// scripts/concordia/footstep-surface.mjs. Only the generic
    /// Kenney set exists in tree; per-surface audio is a named
    /// gap, pitch/volume shaping is tuning-pending proposal.
    /// Behind cf.audio.footsteps (default OFF): Footsteps.cs
    /// legacy path runs exactly when off. Surface detection is
    /// editor cross-lane (caller passes "unknown" until then).
    /// </summary>
    public static class FootstepSurface
    {
        public const float BaseVolume = 0.4f;    // Footsteps.cs
        public const float StrideFactor = 0.62f; // Footsteps.cs
        public const float ReducedMotionVolumeFactor = 0.6f; // proposal

        public static float PitchFor(string surface)
        {
            switch (surface)
            {
                case "stone": return 1.05f;
                case "wood": return 0.95f;
                case "grass": return 0.85f;
                case "dirt": return 0.9f;
                case "sand": return 0.8f;
                case "snow": return 0.75f;
                case "metal": return 1.2f;
                case "water": return 0.7f;
                default: return 1f;
            }
        }

        /// <summary>Volume for one step; 0 = inaudible/muted.</summary>
        public static float Plan(float speedMps, bool crouched,
            bool reducedMotion, float volumeScale)
        {
            float speed = speedMps > 0f ? speedMps : 0f;
            if (speed < 0.5f) return 0f;
            float scale = float.IsNaN(volumeScale) ? 1f
                : (volumeScale < 0f ? 0f : (volumeScale > 1f ? 1f : volumeScale));
            float speedFactor = 0.5f + speed / 12f;
            if (speedFactor > 1f) speedFactor = 1f;
            float volume = BaseVolume * speedFactor * scale;
            if (crouched) volume *= 0.45f;
            if (reducedMotion) volume *= ReducedMotionVolumeFactor;
            return volume;
        }
    }
}
