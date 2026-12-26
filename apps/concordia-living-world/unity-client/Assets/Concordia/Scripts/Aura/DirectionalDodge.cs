
using System;

namespace Concordia.Aura
{
    public enum DodgeDirection { Forward, Right, Back, Left }

    /// <summary>
    /// AN-F12 directional dodge. Mirror of
    /// scripts/concordia/directional-dodge.mjs. Back/forward clips
    /// real; left/right null (named gaps, strafe walks are not
    /// substitutes). I-frame fractions are tuning-pending
    /// proposals. Behind cf.anim.combat (default OFF); feel
    /// proof-blocked-editor.
    /// </summary>
    public static class DirectionalDodge
    {
        public const float IFrameStartFractionProposal = 0.1f;
        public const float IFrameEndFractionProposal = 0.6f;
        public const float DistanceMProposal = 2.2f;

        public static DodgeDirection DirectionForAngle(float angleDeg)
        {
            float a = ((angleDeg + 180f) % 360f + 360f) % 360f - 180f;
            float abs = Math.Abs(a);
            if (abs <= 45f) return DodgeDirection.Forward;
            if (abs > 135f) return DodgeDirection.Back;
            return a > 0f ? DodgeDirection.Right : DodgeDirection.Left;
        }

        public static string ClipFor(DodgeDirection direction, bool sprinting)
        {
            switch (direction)
            {
                case DodgeDirection.Back: return "Standing_Dodge_Backward";
                case DodgeDirection.Forward:
                    return sprinting ? "Running_Slide" : "Dive_Roll";
                default: return null; // left/right gaps named in JS map
            }
        }
    }
}
