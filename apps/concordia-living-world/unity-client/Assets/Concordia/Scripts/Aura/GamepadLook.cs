
using System;

namespace Concordia.Aura
{
    /// <summary>
    /// AN-F23 gamepad look curves + sensitivity. Mirror of
    /// scripts/concordia/gamepad-look.mjs: radial deadzone rescaled
    /// to full deflection, expo curve on magnitude, sensitivity in
    /// the existing 0.2..3 mouse band. Deadzone/exponent/base-rate
    /// are proposals for the AN-F21 editor feel pass. Flag off
    /// (cf.input.gamepadLook, default): raw passthrough.
    /// </summary>
    public static class GamepadLook
    {
        public const float BaseLookDegPerSec = 180f; // proposal
        public const float DefaultSensitivity = 1f;
        public const float DefaultDeadzone = 0.15f; // proposal
        public const float DefaultExponent = 1.6f; // proposal

        static float Clamp(float v, float lo, float hi, float dflt)
        {
            if (float.IsNaN(v) || float.IsInfinity(v)) return dflt;
            return v < lo ? lo : (v > hi ? hi : v);
        }

        public static void ShapeStick(float x, float y, float deadzone,
            float exponent, out float ox, out float oy)
        {
            ox = 0f; oy = 0f;
            if (float.IsNaN(x) || float.IsNaN(y)) return;
            float dz = Clamp(deadzone, 0f, 0.4f, DefaultDeadzone);
            float ex = Clamp(exponent, 1f, 3f, DefaultExponent);
            float rawMag = (float)Math.Sqrt(x * x + y * y);
            float mag = Math.Min(1f, rawMag);
            if (mag <= dz || rawMag == 0f) return;
            float rescaled = (mag - dz) / (1f - dz);
            float shaped = (float)Math.Pow(rescaled, ex);
            float k = shaped / rawMag;
            ox = x * k; oy = y * k;
        }

        public static void LookDelta(float x, float y, float dtSec,
            float sensitivity, float deadzone, float exponent,
            bool invertY, bool flagOn, out float yawDeg, out float pitchDeg)
        {
            float dt = float.IsNaN(dtSec) || dtSec < 0f ? 0f : dtSec;
            if (!flagOn)
            {
                yawDeg = (float.IsNaN(x) ? 0f : x) * BaseLookDegPerSec * dt;
                pitchDeg = (float.IsNaN(y) ? 0f : y) * BaseLookDegPerSec * dt;
                return;
            }
            float sx, sy;
            ShapeStick(x, y, deadzone, exponent, out sx, out sy);
            float rate = BaseLookDegPerSec *
                Clamp(sensitivity, 0.2f, 3f, DefaultSensitivity) * dt;
            yawDeg = sx * rate;
            pitchDeg = (invertY ? -sy : sy) * rate;
        }
    }
}
