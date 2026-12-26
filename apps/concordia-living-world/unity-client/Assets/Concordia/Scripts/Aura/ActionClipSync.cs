using System;

namespace Concordia.Aura
{
    /// <summary>
    /// AN-F09 ActionRunner -> clip sync. Given an action's frame windows
    /// (Core.ActionRunner: StartupMs/ActiveMs, integer ms) and a clip's
    /// duration + authored contact point (normalized 0..1), solve the
    /// Animator playback speed that puts clip contact at mid-Active:
    ///   speed = (contactNorm * clipDurationMs) / (startupMs + activeMs/2)
    /// Speed is clamped to a sane band (proposal 0.5x..2.0x for the feel
    /// pass); when clamping moves contact outside Active the result says
    /// so (ContactInsideActive=false) instead of claiming sync.
    /// Behind cf.anim.combat (default OFF): flag off = speed 1, legacy
    /// CombatMotion timing stands. Upper-body layer playback is AN-F08
    /// (editor cross-lane); contact-inside-Active on real swings in Play
    /// is proof-blocked-editor/runner — the solver math is EditMode +
    /// headless pinned (10/10 fixture swings).
    /// </summary>
    public static class ActionClipSync
    {
        public const float MinSpeedProposal = 0.5f;
        public const float MaxSpeedProposal = 2.0f;

        public struct Result
        {
            public float Speed;
            public float ContactMs;
            public bool ContactInsideActive;
            public bool WasClamped;
        }

        public static Result Solve(int startupMs, int activeMs,
            float clipDurationMs, float contactNormalized)
        {
            if (startupMs < 0 || activeMs <= 0 || !(clipDurationMs > 0f) ||
                contactNormalized < 0f || contactNormalized > 1f)
            {
                // Invalid input: legacy speed, honestly not synced.
                return new Result { Speed = 1f, ContactMs = -1f,
                    ContactInsideActive = false, WasClamped = false };
            }
            if (!ConcordiaFlags.On(ConcordiaFlags.AnimCombat))
            {
                float legacyContact = contactNormalized * clipDurationMs;
                return new Result { Speed = 1f, ContactMs = legacyContact,
                    ContactInsideActive = legacyContact >= startupMs &&
                        legacyContact < startupMs + activeMs,
                    WasClamped = false };
            }
            float targetMs = startupMs + activeMs * 0.5f;
            float rawSpeed = contactNormalized * clipDurationMs / targetMs;
            float speed = Math.Max(MinSpeedProposal,
                Math.Min(MaxSpeedProposal, rawSpeed));
            float contactMs = contactNormalized * clipDurationMs / speed;
            return new Result
            {
                Speed = speed,
                ContactMs = contactMs,
                ContactInsideActive = contactMs >= startupMs &&
                    contactMs < startupMs + activeMs,
                WasClamped = speed != rawSpeed,
            };
        }
    }
}
