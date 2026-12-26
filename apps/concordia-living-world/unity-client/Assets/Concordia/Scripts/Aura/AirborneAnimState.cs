namespace Concordia.Aura
{
    /// <summary>
    /// AN-F05 jump / fall / land animation state. Pure resolver: the
    /// caller supplies grounded from the locomotion snapshot (post-Move,
    /// authoritative) — NOT CharacterController.isGrounded read before
    /// Move, which is last frame's answer (the plan's isGrounded loose
    /// end). Clip names are real Mixamo manifest clips (AN-01 plan):
    /// Jumping_Up, Falling_Idle, Falling_To_Landing. Behind
    /// cf.anim.jumpFallLand (default OFF): flag off, ConcordiaPlayer
    /// never calls this and legacy person.Jump()/Land() stand alone.
    /// Aura Verify F-05 (feel) is proof-blocked-editor/runner.
    /// </summary>
    public enum AirbornePhase { Grounded, Rising, Falling, Landing }

    public static class AirborneAnimState
    {
        public const string JumpClip = "Jumping_Up";
        public const string FallClip = "Falling_Idle";
        public const string LandClip = "Falling_To_Landing";
        /// <summary>Vertical speed above which airborne reads as rising.</summary>
        public const float RiseThresholdMps = 0.5f;
        /// <summary>Fall speed at touchdown that earns the land clip
        /// (a step off a curb does not play Falling_To_Landing).</summary>
        public const float LandImpactThresholdMps = -3f;

        /// <summary>Resolve this frame's phase. landingSecondsLeft is the
        /// caller's land-clip timer; while it runs and grounded, phase
        /// stays Landing so the clip is not cut by locomotion.</summary>
        public static AirbornePhase Resolve(bool grounded, float verticalVelocity,
            float fallSpeedAtTouchdown, float landingSecondsLeft)
        {
            if (grounded)
                return landingSecondsLeft > 0f &&
                       fallSpeedAtTouchdown <= LandImpactThresholdMps
                    ? AirbornePhase.Landing : AirbornePhase.Grounded;
            return verticalVelocity > RiseThresholdMps
                ? AirbornePhase.Rising : AirbornePhase.Falling;
        }

        /// <summary>Clip for a phase, or null when locomotion owns the
        /// body (Grounded). Null is honest: no clip is invented.</summary>
        public static string ClipFor(AirbornePhase phase)
        {
            switch (phase)
            {
                case AirbornePhase.Rising: return JumpClip;
                case AirbornePhase.Falling: return FallClip;
                case AirbornePhase.Landing: return LandClip;
                default: return null;
            }
        }

        /// <summary>True on the touchdown frame that should start the
        /// land clip (was airborne, now grounded, fell fast enough).</summary>
        public static bool ShouldStartLanding(bool wasGrounded, bool grounded,
            float fallSpeedAtTouchdown) =>
            !wasGrounded && grounded &&
            fallSpeedAtTouchdown <= LandImpactThresholdMps;
    }
}
